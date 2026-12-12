#!/usr/bin/env python3
"""Collect one paired-benchmark run record from real session data.

Reads a finished Run's session logs (parent plus every child session) and the
cost-meter ledger, then prints a record shaped for `scripts/compare-runs.mjs`.

Strict by design: a missing session log, a missing ledger entry, or a mixed
parent route is an error, never a zero or an estimate. Metrics that the data
cannot prove stay null so the analyzer reports "insufficient data" instead of a
fake improvement.

Usage:
  collect-metrics.py --case small-fix --variant candidate --repetition 1 \
      --cache-mode warm --environment-key dev-flexnet --workload-hash abc123 \
      --parent session-xxxx [--child session-yyyy ...] --quality-pass --parallel-eligible

Exit codes: 0 record printed, 2 bad input or missing data.
"""

import argparse
import collections
import ctypes
import ctypes.util
import json
import math
import pathlib
import sys

CASES = ['small-fix', 'independent-three', 'cross-file', 'serial', 'long-build', 'access-block', 'deterministic-failure', 'recovery-retry']
VARIANTS = ['direct', 'v1.6.2', 'candidate']

LIBZSTD_HELP = 'libzstd (zstd runtime) is required to read session.v4.jsonl.zstd'


def load_libzstd():
    name = ctypes.util.find_library('zstd')
    if name is None:
        raise ValueError(LIBZSTD_HELP)
    lib = ctypes.CDLL(name)
    bindings = [
        ('ZSTD_findFrameCompressedSize', ctypes.c_size_t, [ctypes.c_void_p, ctypes.c_size_t]),
        ('ZSTD_decompressBound', ctypes.c_ulonglong, [ctypes.c_void_p, ctypes.c_size_t]),
        ('ZSTD_decompress', ctypes.c_size_t, [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_size_t]),
        ('ZSTD_isError', ctypes.c_uint, [ctypes.c_size_t]),
        ('ZSTD_getErrorName', ctypes.c_char_p, [ctypes.c_size_t]),
    ]
    for name_, restype, argtypes in bindings:
        fn = getattr(lib, name_)
        fn.restype = restype
        fn.argtypes = argtypes
    return lib


def iter_events(path, lib):
    """Yield decoded event dicts from a multi-frame zstd JSONL session log."""
    data = path.read_bytes()
    offset = 0
    frames = 0
    raw = ctypes.create_string_buffer(data, len(data))
    while offset < len(data):
        src = ctypes.cast(ctypes.byref(raw, offset), ctypes.c_char_p)
        remaining = len(data) - offset
        frame_size = lib.ZSTD_findFrameCompressedSize(src, remaining)
        if lib.ZSTD_isError(frame_size) or not 0 < frame_size <= remaining:
            raise ValueError(f'{path}: corrupt or incomplete zstd frame {frames}')
        bound = int(lib.ZSTD_decompressBound(src, frame_size))
        if not 0 < bound <= 128 * 1024 * 1024:
            raise ValueError(f'{path}: invalid or oversized decoded frame {frames}')
        out = ctypes.create_string_buffer(bound)
        written = lib.ZSTD_decompress(out, bound, src, frame_size)
        if lib.ZSTD_isError(written):
            raise ValueError(f'{path}: zstd frame {frames} failed: {lib.ZSTD_getErrorName(written).decode()}')
        for number, line in enumerate(out.raw[:written].decode('utf-8').splitlines(), 1):
            if not line.strip():
                continue
            try:
                record = json.loads(line)
            except ValueError as error:
                raise ValueError(f'{path}: invalid JSON in frame {frames}, line {number}') from error
            if not isinstance(record, dict):
                raise ValueError(f'{path}: expected JSON object in frame {frames}, line {number}')
            yield record
        offset += frame_size
        frames += 1
    if frames == 0:
        raise ValueError(f'{path}: no zstd frame decoded')


def find_log(sessions_root, session_id):
    matches = sorted(sessions_root.glob(f'*/{session_id}/session.v4.jsonl.zstd'))
    if not matches:
        raise ValueError(f'no session log for {session_id} under {sessions_root}')
    if len(matches) > 1:
        raise ValueError(f'ambiguous session log for {session_id}: {matches}')
    return matches[0]


def own_events(path, lib):
    # A nested fork may already contain earlier end markers. Find the last
    # boundary before aggregating. Two streaming passes avoid buffering events.
    boundary = -1
    created = None
    for i, event in enumerate(iter_events(path, lib)):
        if i == 0:
            created = event.get('createdAt', (event.get('data') or {}).get('createdAt'))
        if event.get('type') == 'session/end-seed':
            boundary = i
    if boundary >= 0 and type(created) is not int:
        raise ValueError(f'{path}: seed boundary lacks createdAt')
    for i, event in enumerate(iter_events(path, lib)):
        if i <= boundary:
            continue
        if event.get('type') in ('assistant/message', 'request/header', 'turn/start', 'turn/end'):
            if created is not None and (type(created) is not int or type(event.get('time')) is not int or event['time'] < created):
                raise ValueError(f'{path}: unreliable seed boundary before createdAt')
        yield event


def summarize(path, lib):
    """Token totals, wall time and the routes actually requested in one log."""
    usage = collections.Counter()
    routes = collections.Counter()
    times = []
    turns = {}
    open_turns = {}
    messages = 0
    missing_usage = set()
    usage_keys = ('inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens')
    for event in own_events(path, lib):
        kind = event.get('type')
        when = event.get('time')
        timestamped = type(when) is int and 1_000_000_000_000 <= when <= 10_000_000_000_000
        if timestamped:
            times.append(when)
        if kind in ('turn/start', 'turn/end'):
            turn = (event.get('data') or {}).get('turn')
            if type(turn) is not int or not timestamped:
                raise ValueError(f'{path}: invalid turn id or timestamp')
            if kind == 'turn/start':
                if turn in open_turns or turn in turns:
                    raise ValueError(f'{path}: duplicate turn start {turn}')
                open_turns[turn] = when
            else:
                start = open_turns.pop(turn, None)
                if start is None or when < start:
                    raise ValueError(f'{path}: unmatched or reversed turn end {turn}')
                turns[turn] = (start, when)
        if kind == 'assistant/message':
            messages += 1
            counts = (event.get('data') or {}).get('usage') or {}
            for key in usage_keys:
                value = counts.get(key)
                if type(value) is int and value >= 0:
                    usage[key] += value
                else:
                    missing_usage.add(key)
        elif kind == 'request/header':
            config = ((event.get('data') or {}).get('header') or {}).get('config') or {}
            route = (config.get('provider'), config.get('model'), config.get('reasoningEffort'))
            routes[route] += 1
    if not times:
        raise ValueError(f'{path}: no timestamped events, cannot measure wall time')
    if open_turns:
        raise ValueError(f'{path}: unclosed turns {sorted(open_turns)}')
    # Measure the union: count overlaps once, and exclude idle gaps.
    active_ms = 0
    end = 0
    for start, stop in sorted(turns.values()):
        active_ms += max(0, stop - max(start, end))
        end = max(end, stop)
    span_ms = max(times) - min(times)
    return {
        # Request headers mark configuration changes, not every model call.
        'usage': {key: usage[key] if messages and key not in missing_usage else None for key in usage_keys},
        'routes': routes,
        'active_ms': active_ms if turns else None,
        'first': min((a for a, _ in turns.values()), default=None),
        'last': end if turns else None,
        'turns': len(turns),
        'span_ms': span_ms,
        'messages': messages,
    }


def ledger_sessions(path):
    data = json.loads(path.read_text())
    for day in sorted((data.get('days') or {}).values(), key=lambda value: value.get('date', '')):
        for row in day.get('sessions') or []:
            yield day.get('date'), row


def known_sum(values):
    values = list(values)
    return None if any(value is None for value in values) else sum(values)


def summarize_cost(rows, session_ids):
    costs = {}
    for day, row in rows:
        session_id = row.get('id')
        if session_id not in session_ids:
            continue
        if not isinstance(day, str) or not day or (day, session_id) in costs:
            raise ValueError(f'invalid or duplicate daily ledger row for {session_id}')
        costs[day, session_id] = row
    missing = session_ids - {session_id for _, session_id in costs}
    if missing:
        raise ValueError(f'ledger has no cost row for {sorted(missing)} (retention may have rolled it off)')

    def currency(key):
        values = (row.get(key) for row in costs.values())
        total = known_sum(value if type(value) in (int, float) and math.isfinite(value) and value >= 0 else None
                          for value in values)
        return total if total is not None and math.isfinite(total) else None

    combined, api = currency('costCny'), currency('apiCostCny')
    equivalent = None
    if combined is not None and api is not None:
        if any(row['costCny'] + 1e-9 < row['apiCostCny'] for row in costs.values()):
            raise ValueError('API estimate exceeds combined cost')
        equivalent = max(0, combined - api)
    return api, equivalent, combined, currency('cost'), sorted({day for day, _ in costs})


def main(argv):
    parser = argparse.ArgumentParser(description='Collect one paired benchmark record from real session data.')
    parser.add_argument('--case', required=True, choices=CASES)
    parser.add_argument('--variant', required=True, choices=VARIANTS)
    parser.add_argument('--repetition', required=True, type=int)
    parser.add_argument('--cache-mode', required=True, choices=['cold', 'warm'])
    parser.add_argument('--environment-key', required=True)
    parser.add_argument('--workload-hash', required=True)
    parser.add_argument('--parent', required=True, help='parent (orchestrating) session id')
    parser.add_argument('--child', action='append', default=[], help='child session id, repeatable')
    parser.add_argument('--quality-pass', action='store_true')
    parser.add_argument('--parallel-eligible', action='store_true')
    dsh_home = pathlib.Path.home() / '.dsh'
    parser.add_argument('--sessions-root', default=str(dsh_home / 'sessions'))
    parser.add_argument('--ledger', default=str(dsh_home / 'storages' / 'cost-meter' / 'ledger.json'))
    parser.add_argument('--out', help='write the record here instead of stdout')
    args = parser.parse_args(argv)

    if args.repetition < 1:
        raise ValueError('--repetition must be a positive integer')
    ids = [args.parent, *args.child]
    if len(set(ids)) != len(ids) or any(not sid or not all(c.isascii() and (c.isalnum() or c in '-_') for c in sid) for sid in ids):
        raise ValueError('session ids must be distinct and contain only ASCII letters, digits, hyphens or underscores')
    lib = load_libzstd()
    sessions_root = pathlib.Path(args.sessions_root)
    ledger_path = pathlib.Path(args.ledger)
    if not ledger_path.is_file():
        raise ValueError(f'ledger not found: {ledger_path}')

    parent = summarize(find_log(sessions_root, args.parent), lib)
    children = [summarize(find_log(sessions_root, child), lib) for child in args.child]

    totals = {key: known_sum(s['usage'][key] for s in [parent, *children]) for key in parent['usage']}
    cost_cny, equivalent, combined, cost_usd, cost_days = summarize_cost(ledger_sessions(ledger_path), set(ids))
    sessions = [parent, *children]
    wall = None
    if all(s['turns'] for s in sessions):
        wall = max(s['last'] for s in sessions) - min(s['first'] for s in sessions)

    routes = parent['routes']
    if len(routes) != 1:
        raise ValueError(f'parent log mixed {len(routes)} routes: {list(routes)}; pin one route per benchmark run')
    provider, model, effort = next(iter(routes))
    if not all(isinstance(value, str) and value.strip() for value in (provider, model)):
        raise ValueError('parent route has no explicit provider or model')
    if not isinstance(effort, str) or not effort.strip() or effort in ('inherit', 'unknown'):
        effort = None

    record = {
        'case_id': args.case,
        'variant': args.variant,
        'repetition': args.repetition,
        'cache_mode': args.cache_mode,
        'environment_key': args.environment_key,
        'workload_hash': args.workload_hash,
        'model_key': f'{provider}/{model}',
        'reasoning_effort': effort,
        'quality_pass': bool(args.quality_pass),
        'parallel_eligible': bool(args.parallel_eligible),
        'total_cost_yuan': cost_cny,
        'cost_basis': 'api-estimate',
        'wall_ms': wall,
        'parent_input_tokens': parent['usage']['inputTokens'],
        'evidence': {
            'parent_active_ms': parent['active_ms'],
            'subscription_equivalent_yuan': equivalent,
            'combined_yuan': combined,
            'parent_session': args.parent,
            'child_sessions': list(args.child),
            'parent_route_headers': sum(routes.values()),
            'parent_messages': parent['messages'],
            'parent_turns': parent['turns'],
            'parent_log_span_ms': parent['span_ms'],
            'parent_output_tokens': parent['usage']['outputTokens'],
            'parent_cache_read_tokens': parent['usage']['cacheReadTokens'],
            'child_route_headers': sum(sum(child['routes'].values()) for child in children),
            'all_input_tokens': totals['inputTokens'],
            'all_output_tokens': totals['outputTokens'],
            'all_cache_read_tokens': totals['cacheReadTokens'],
            'cost_usd': cost_usd,
            'cost_days': cost_days,
        },
    }
    text = json.dumps(record, ensure_ascii=False, indent=2)
    if args.out:
        pathlib.Path(args.out).write_text(text + '\n')
        print(f'wrote {args.out}')
    else:
        print(text)
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1:]))
    except (OSError, ValueError, TypeError, AttributeError, OverflowError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(2)

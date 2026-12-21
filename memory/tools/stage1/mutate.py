#!/usr/bin/env python3
"""mutate.py <file> <old> <new> -- <vitest args...>: apply one textual change, run vitest, restore, print the summary."""
import subprocess, sys
i = sys.argv.index('--')
path, old, new = sys.argv[1:i]
args = sys.argv[i + 1:]
src = open(path).read()
if src.count(old) != 1:
    print(f'MUTANT NOT APPLIED: {src.count(old)} matches for {old!r}'); sys.exit(2)
open(path, 'w').write(src.replace(old, new))
try:
    out = subprocess.run(['npx', 'vitest', 'run', *args], capture_output=True, text=True).stdout
finally:
    open(path, 'w').write(src)
fails = [l.strip() for l in out.splitlines() if l.strip().startswith(('FAIL', '×'))]
tests = [l.strip() for l in out.splitlines() if l.strip().startswith('Tests')]
print(('KILLED' if fails else 'SURVIVED'), '|', old[:60].replace('\n', ' '), '->', new[:60].replace('\n', ' '), '|', tests)
for f in sorted(set(fails))[:6]:
    print('   ', f[:170])

#!/usr/bin/env bash
# Phase 1 smoke test per framework-plan.md §10.
# Exercises the end-to-end flow of the new tiered-protection model.
# Exits 0 on success, 1 on any failure.

set -euo pipefail

SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FRAMEWORK_DIR="$(cd "$SCRIPTS_DIR/../../.." && pwd)"

echo "== Phase 1 smoke test =="
echo "Framework: $FRAMEWORK_DIR"

# Set up a temp repo mirroring the framework's scripts directory.
TMP=$(mktemp -d -t yolo-smoke-XXXXXX)
trap "rm -rf '$TMP'" EXIT

REPO="$TMP/repo"
mkdir -p "$REPO"
cd "$REPO"
git init -q -b main
git config user.email t@t.t
git config user.name t

# Copy the framework into the test repo so hooks work.
mkdir -p "$REPO/.claude"
cp -r "$FRAMEWORK_DIR/.claude/yolo" "$REPO/.claude/"
mkdir -p "$REPO/workspace/features"

echo "seed" > README.md
git add README.md
git -c commit.gpgsign=false commit -q -m "seed"

# ── Test 1: out-of-plan edit on main produces advisory + exit 0 ──
echo ""
echo "Test 1: out-of-plan edit on main → advisory + exit 0"
INPUT='{"tool_name":"Write","tool_input":{"file_path":"src/foo.ts"}}'
if CLAUDE_PROJECT_DIR="$REPO" node "$REPO/.claude/yolo/scripts/hook-pre-write.js" <<< "$INPUT" 2> /tmp/smoke-t1.err; then
  if grep -q "YOLO advisory:" /tmp/smoke-t1.err; then
    echo "  PASS: advisory emitted, exit 0"
  else
    echo "  FAIL: exit 0 but no advisory message"
    cat /tmp/smoke-t1.err
    exit 1
  fi
else
  echo "  FAIL: unexpected block"
  cat /tmp/smoke-t1.err
  exit 1
fi

# ── Test 2: write to audit substrate (.audit.log) → block (exit 2) ──
echo ""
echo "Test 2: write to .audit.log → block (exit 2)"
mkdir -p "$REPO/workspace"
INPUT='{"tool_name":"Write","tool_input":{"file_path":"workspace/.audit.log"}}'
if CLAUDE_PROJECT_DIR="$REPO" node "$REPO/.claude/yolo/scripts/hook-pre-write.js" <<< "$INPUT" 2> /tmp/smoke-t2.err; then
  echo "  FAIL: audit substrate write not blocked"
  exit 1
else
  CODE=$?
  if [ "$CODE" = "2" ]; then
    echo "  PASS: blocked with exit 2"
  else
    echo "  FAIL: expected exit 2, got $CODE"
    exit 1
  fi
fi

# ── Test 3: CI=1 → fail-open even for audit substrate ──
echo ""
echo "Test 3: CI=1 → fail-open (exit 0)"
INPUT='{"tool_name":"Write","tool_input":{"file_path":"workspace/.audit.log"}}'
if CI=1 CLAUDE_PROJECT_DIR="$REPO" node "$REPO/.claude/yolo/scripts/hook-pre-write.js" <<< "$INPUT" 2> /tmp/smoke-t3.err; then
  echo "  PASS: CI=1 fail-open works"
else
  echo "  FAIL: CI=1 did not fail-open"
  cat /tmp/smoke-t3.err
  exit 1
fi

# ── Test 4: YOLO_BYPASS with reason allows audit substrate write ──
echo ""
echo "Test 4: YOLO_BYPASS=\"reason\" → allow"
INPUT='{"tool_name":"Write","tool_input":{"file_path":"workspace/.audit.log"}}'
if YOLO_BYPASS="investigating corrupt log" CLAUDE_PROJECT_DIR="$REPO" \
    node "$REPO/.claude/yolo/scripts/hook-pre-write.js" <<< "$INPUT" 2> /tmp/smoke-t4.err; then
  echo "  PASS: bypass with reason accepted"
else
  echo "  FAIL: bypass with reason rejected"
  cat /tmp/smoke-t4.err
  exit 1
fi

# ── Test 5: YOLO_BYPASS=1 (no reason) → rejected ──
echo ""
echo "Test 5: YOLO_BYPASS=1 (no reason) → rejected"
INPUT='{"tool_name":"Write","tool_input":{"file_path":"workspace/.audit.log"}}'
if YOLO_BYPASS=1 CLAUDE_PROJECT_DIR="$REPO" \
    node "$REPO/.claude/yolo/scripts/hook-pre-write.js" <<< "$INPUT" 2> /tmp/smoke-t5.err; then
  echo "  FAIL: bypass without reason accepted"
  exit 1
else
  CODE=$?
  if [ "$CODE" = "2" ]; then
    echo "  PASS: bypass without reason rejected"
  else
    echo "  FAIL: expected exit 2, got $CODE"
    exit 1
  fi
fi

# ── Test 6: doctor runs green on a fresh repo ──
echo ""
echo "Test 6: doctor.js on fresh repo → all green"
if CLAUDE_PROJECT_DIR="$REPO" node "$REPO/.claude/yolo/scripts/doctor.js" > /tmp/smoke-t6.out 2>&1; then
  if grep -q "SUMMARY: all green" /tmp/smoke-t6.out; then
    echo "  PASS: doctor reports all green"
  else
    echo "  FAIL: doctor did not report all green"
    cat /tmp/smoke-t6.out
    exit 1
  fi
else
  CODE=$?
  echo "  FAIL: doctor exited $CODE"
  cat /tmp/smoke-t6.out
  exit 1
fi

# ── Test 7: drift log created after out-of-plan edit ──
echo ""
echo "Test 7: drift log shard created after advisory edit"
DRIFT_DIR="$REPO/.claude/yolo/state/drift"
if [ -d "$DRIFT_DIR" ] && [ "$(ls -1 "$DRIFT_DIR" 2>/dev/null | wc -l)" -gt 0 ]; then
  SHARD=$(ls -1 "$DRIFT_DIR"/*.log 2>/dev/null | head -1)
  if [ -f "$SHARD" ] && [ -s "$SHARD" ]; then
    echo "  PASS: drift shard exists and has entries"
    echo "    shard: $SHARD"
    echo "    lines: $(wc -l < "$SHARD")"
  else
    echo "  FAIL: drift shard empty"
    exit 1
  fi
else
  echo "  FAIL: no drift directory or shards"
  exit 1
fi

# ── Test 8: path resolver test suite passes ──
echo ""
echo "Test 8: test-resolve-feature-for-path.js passes"
if node "$FRAMEWORK_DIR/.claude/yolo/scripts/test-resolve-feature-for-path.js" > /tmp/smoke-t8.out 2>&1; then
  PASSED=$(grep -oE '[0-9]+ passed' /tmp/smoke-t8.out | head -1)
  echo "  PASS: $PASSED"
else
  echo "  FAIL: resolver tests failed"
  cat /tmp/smoke-t8.out
  exit 1
fi

# ── Test 9: test-hooks.js passes ──
echo ""
echo "Test 9: test-hooks.js passes"
if node "$FRAMEWORK_DIR/.claude/yolo/scripts/test-hooks.js" > /tmp/smoke-t9.out 2>&1; then
  RESULT=$(grep -oE 'Results: [0-9]+ passed, [0-9]+ failed' /tmp/smoke-t9.out | head -1)
  echo "  PASS: $RESULT"
else
  echo "  FAIL: test-hooks failed"
  tail -20 /tmp/smoke-t9.out
  exit 1
fi

# ── Test 10: test-yolo.js passes ──
echo ""
echo "Test 10: test-yolo.js passes"
if node "$FRAMEWORK_DIR/.claude/yolo/scripts/test-yolo.js" > /tmp/smoke-t10.out 2>&1; then
  RESULT=$(grep -oE 'Results: [0-9]+ passed, [0-9]+ failed' /tmp/smoke-t10.out | head -1)
  echo "  PASS: $RESULT"
else
  echo "  FAIL: test-yolo failed"
  tail -20 /tmp/smoke-t10.out
  exit 1
fi

echo ""
echo "Test 11: doctor on empty repo (no commits) surfaces bootstrap error"
EMPTY=$(mktemp -d -t yolo-empty-XXXXXX)
cd "$EMPTY"
git init -q -b main
# Copy the framework but do not make any commit.
mkdir -p "$EMPTY/.claude"
cp -r "$FRAMEWORK_DIR/.claude/yolo" "$EMPTY/.claude/"
if CLAUDE_PROJECT_DIR="$EMPTY" node "$EMPTY/.claude/yolo/scripts/doctor.js" > /tmp/smoke-t11.out 2>&1; then
  :
fi
if grep -q "repo has no commits" /tmp/smoke-t11.out; then
  echo "  PASS: doctor surfaces empty-repo bootstrap error"
else
  echo "  FAIL: doctor did not detect empty repo"
  cat /tmp/smoke-t11.out
  exit 1
fi
rm -rf "$EMPTY"

echo ""
echo "== All 11 smoke tests passed =="
exit 0

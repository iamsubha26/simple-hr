#!/usr/bin/env bash
# Verifies all 3 skill repos, governance docs, and General Manager are loaded properly
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/env.sh"

echo "=== Skill & Agent Team Verification ==="
for req in AGENTS.md CLAUDE.md CONSTRAINTS.md PRODUCT.md DESIGN.md docs/TEAM_CHARTER.md docs/REFINED_PROMPT.md; do
  if [ -e "$PAYROLL_ROOT/$req" ]; then
    echo "[PASS] Found $req"
  else
    echo "[FAIL] Missing $req"
    exit 1
  fi
done

for repo in agent-skills impeccable test-automation-skills-agents; do
  if [ -d "$PAYROLL_ROOT/vendor/$repo" ]; then
    echo "[PASS] Repo vendor/$repo present"
  else
    echo "[FAIL] Missing vendor/$repo"
    exit 1
  fi
done

for key_skill in spec-driven-development planning-and-task-breakdown test-driven-development code-review-and-quality shipping-and-launch impeccable playwright-e2e-testing a11y-playwright-testing api-testing qa-manual-istqb qa-investigation; do
  if [ -e "$PAYROLL_ROOT/.claude/skills/$key_skill/SKILL.md" ]; then
    echo "[PASS] Skill ready: $key_skill"
  else
    echo "[FAIL] Missing skill: $key_skill"
    exit 1
  fi
done

if [ -e "$PAYROLL_ROOT/.claude/agents/hrms-general-manager.agent.md" ]; then
  echo "[PASS] General Manager agent ready: hrms-general-manager"
else
  echo "[FAIL] Missing hrms-general-manager"
  exit 1
fi

echo "TOTAL SKILLS LINKED (.claude/skills): $(ls -1 "$PAYROLL_ROOT/.claude/skills" | wc -l | tr -d ' ')"
echo "TOTAL AGENTS LINKED (.claude/agents): $(ls -1 "$PAYROLL_ROOT/.claude/agents" | wc -l | tr -d ' ')"
echo "RESULT: PASS"

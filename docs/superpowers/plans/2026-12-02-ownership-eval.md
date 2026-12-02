# Ownership evaluation implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Evaluate B6's ownership and occurrence model against B5 without tuning on heldout outcomes.

**Architecture:** Generate research-only B6 modules from frozen B5 sources. Reuse the real extension/native-host harness and existing independent multiset/public graders. Keep new fixture authorship separate from implementation and publish rerunnable source and evidence locally.

**Tech Stack:** Node 24, Chromium, Rust native host, node:test.

**Spec:** tools/eval/records-ownership-protocol.md (the prior mathematical proposal and user execution instruction authorize this research).

## Global Constraints

- No production source modifications, no grader relaxation, five repetitions, no retries.
- Freeze candidate/runner/grader before opening new fixture details; never tune after exposure.
- All LLM fixture authorship/review uses gpt-5.6-luna, effort low; no model browser-task calls.
- Preserve failures and ambiguity; tokens and agent latency remain unverified.

## Review Focus

- External navigation belonging to another widget must not be adopted by proximity alone.
- Identical positions in distinct lists must preserve multiplicity.
- Incomplete text-only virtual identity must not become a proof of completeness.
- Nonterminal statuses can add latency or cause unnecessary probing; report it.
- Transport failures and stale traces must never become successful runs.

## Task 1: Research candidate

Files: create tools/eval/records-ownership-variants.mjs and records-ownership.test.mjs.
Interface: sources('B5'|'B6') => {collect,actions,hashes}; prior sources('B5') remains byte-identical.
- [ ] Add browser tests for enclosing named lists/local positions, accessible external controls, unrelated widgets, delayed status loading and root replacement. Run against B5 and retain RED evidence.
- [ ] Implement only generic ownership, position namespace and bounded continuation behavior. Run tests GREEN plus existing collector checks. Preserve development pilots.

## Task 2: Frozen driver and evidence verifier

Files: create records-ownership-study.mjs, records-ownership-report.mjs and records-ownership-study.test.mjs; update README after results.
Interfaces: existing grade(trace,output,expected,events,args), publicAnswer(row); JSON raw rows and manifest consumed by report/verifier.
- [ ] Add tests proving same-count substitution, missing rows, duplicate rows, capsule tampering and errors fail verification; observe RED.
- [ ] Implement driver/manifest/archive with complete scheduling, rotating order and immutable raw outputs. Run tests GREEN.
- [ ] Freeze hashes and generated modules. Open new fixtures only after freeze. Run every old and new case five times on B5/B6. No algorithm edits after exposure.

## Task 3: Audit and report

- [ ] Regrade all raw rows, audit source oracles and hashes, report every failure and per-case latency regression. Build compressed rerunnable evidence capsule.
- [ ] Run regression checks and repository verification appropriate to eval-only changes.
- [ ] Request a fresh-context small-model/low review; fix only evidence integrity defects with RED/GREEN, never tune frozen algorithm on heldout results.
- [ ] Leave reviewable research branch/worktree, no push/issue comment without explicit authorization.

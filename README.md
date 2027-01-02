<div align="center">
  <img src="icon.svg" alt="dsh-role-team" width="52" height="52" />
  <h1>@descart/dsh-role-team</h1>
  <p><strong>Turn AI into a compounding local team of specialists: plain-text Markdown role memory &amp; a federated multi-root runtime, embedded natively in DeepSeek Harness.</strong></p>
  <p>
    <strong>English</strong> ·
    <a href="README.zh-CN.md">简体中文</a> ·
    <a href="#why-dsh-role-team">Why</a> ·
    <a href="#local-first-markdown-roles--human-gated-memory">Roles &amp; Memory</a> ·
    <a href="#federated-multi-root-runtime--live-workbench">Workbench</a> ·
    <a href="#under-the-hood-architecture--7-core-runtime-mechanisms">Architecture</a> ·
    <a href="#benchmarks--honest-scope">Benchmarks</a> ·
    <a href="#architectural-comparison">Comparison</a> ·
    <a href="#quick-start--upgrade">Quick Start</a> ·
    <a href="https://github.com/ZhangjiaxinGZS/dsh-role-team/discussions">Discussions</a>
  </p>
  <p>
    <a href="https://www.npmjs.com/package/@descart/dsh-role-team"><img src="https://img.shields.io/npm/v/@descart/dsh-role-team?style=flat-square&amp;color=4b6fff" alt="npm version" /></a>
    <img src="https://img.shields.io/badge/DSH-0.4.x-4D6BFE?style=flat-square" alt="DeepSeek Harness compatibility" />
    <img src="https://img.shields.io/badge/tests-1%2C431%20passing-10b981?style=flat-square" alt="1,431 passing unit tests" />
    <a href="https://github.com/DescartHsu/dsh-role-team/stargazers"><img src="https://img.shields.io/github/stars/DescartHsu/dsh-role-team?style=flat-square" alt="GitHub stars" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/github/license/ZhangjiaxinGZS/dsh-role-team?style=flat-square" alt="MIT License" /></a>
    <!-- Uncomment after awesome-dsh-plugin PR is merged:
    <a href="https://awesome-dsh-plugin.com"><img src="https://awesome-dsh-plugin.com/badge.svg" alt="Awesome DSH Plugin" /></a>
    -->
  </p>
</div>

This fork tracks [upstream 0.7.1 and its follow-up fix](https://github.com/ZhangjiaxinGZS/dsh-role-team/commit/52bbd8205abbdead049dd0cc2c9d2bb4940bc068) and targets DSH `0.4.x`. Enable one build per profile because both use the same role directory and service names.

> **Start with a counterintuitive benchmark** (scratch-rebuilding the 25-module, 851-test **Jinja** library, same model, 50-minute cap):
> - **1 trained solo agent**: timed out halfway at **`493/851`**
> - **13 flat agents (2 layers)**: spammed `115` peer messages and finished in **31.0 min**
> - **13 layered agents (3 departments)**: cut peer chatter by **85%** (`17` messages) and passed **`851/851` in 19.9 min** — using **23.5% fewer raw tokens than solo**

> **Two-Part Engineering Deep Dive**:
> - **Part 1**: [**Stop Stuffing Skills Into a Single Agent: Role Memory, Federated Sessions, and Multi-Layer AI Teams**](docs/articles/01-roles-memory-and-layers.en.md)
> - **Part 2**: [**Running 13 AI Agents in One Shared Workspace: Five Runtime Mechanisms Under the Hood**](docs/articles/02-runtime-mechanisms-under-the-hood.en.md)

![dsh-role-team multi-column federated workbench with live org tree and team panels](docs/assets/en/workbench.png)

```sh
dsh plugin --profile desktop add @descart/dsh-role-team@0.11.0
```

### Backup and restore

Go to **Settings → Role Team → Backup and restore** on the DSH host. Choose an existing local folder, mounted share or synced folder. The default is `backups/` beside the role library.

1. Wait for active work to finish. Back up all data, a single role or one team with its roles. Enter a separate password of at least 10 characters. Keep it apart from the encrypted `.rtbackup` file. Lost passwords cannot be recovered.
2. Copy the backup and original workspace documents separately. Install this plugin on a compatible host, preferably with an empty profile and library. Select the folder on the receiving host, load it and verify the file. Import only trusted archives.
3. Review conflicts and missing chats. Map previous paths to existing folders. Confirm to create a safety copy using the same password and restore. Restart DSH fully. Existing identities are never overwritten. For same-host recovery, choose independent role copies to import profiles, experience and knowledge without teams, chats or remote identities.
4. Verify workspaces, roles, teams, models and messages before retiring the old device. Re-enable learning, role timers, remote chat and permissions after review.

Includes published roles and revisions, experience, layout, avatars, knowledge, study records, readable linked training and team sessions, hierarchy, briefs, federated task boards and office assets. Full backups include model presets. Default training folders are recreated. Both the raw JSON and encrypted file are limited to 256 MiB each. Split larger libraries by role or team.

Transfer workspace files, original attachments, DSH logins, providers, service passwords, host schedules and other plugins separately. Chats and excerpts may contain sensitive data. To preserve remote addresses, explicitly include private keys on both manual export and restore. Disable remote chat on the old device first. New addresses require rejoining groups. Automatic replies and contact agent permissions are disabled on import.

Optional daily or weekly backups use host local time and DSH credentials. While DSH runs, missed slots catch up once. Unchanged data is skipped. Each changed snapshot is independently restorable. Retention covers 1–90 managed, unchanged automatic files only. Manual and pre-restore copies stay separate.

### Team topology

Choose **Topology** in the team workbench. Solid lines show reporting relationships. Dashed arrows point from the sender to the recipient when the host provides active delegation records. Toggle the delegation layer to hide or show them.

Search by member name and press Enter to reveal a folded branch or cycle through matches. Select a member to inspect status, manager and related work. Double-click or use **Open chat** to enter the conversation. Browsing preserves unread messages. Drag to pan, use the wheel or pinch to zoom, and click the zoom percentage to fit the whole team. Change reporting relationships in the existing tree editor.

### Team office

#### Live activity and remote viewing

Open **Team workbench → Office → Live activity** to toggle bubbles, follow a speaker, or opt into local speech synthesis. The feed holds up to 100 entries for five minutes. States use fixed labels. Handoffs use board summaries. Only completed reports delivered to a parent while the office is open can appear as report excerpts. Watching makes no additional model calls.

1. The host owner opens **Remote viewing** for an active team. The default view shares numbers, states and handoff relationships. Names and manual excerpt sharing require separate opt-ins.
2. Use the trusted HTTPS origin of a reachable DSH web server. A private HTTPS gateway can forward only `/role-team-office` and its subpaths, preserving Host, Origin and X-Office-Session headers. Supply the origin alone, without a login link. HTTP loopback is for previews on the host only. The plugin does not create tunnels, bind additional ports or change firewall settings.
3. Scan the single-use QR code or open the invitation on another device. Match the six digits and approve on the host within two minutes. Generate a new invitation per device, up to eight per team.
4. To show a specific excerpt, select **Share this entry** in Live activity, review the text and confirm. Only currently approved viewers receive that text. The viewer uses built-in characters and has no chat, file, movement or approval controls.
5. Keep the DSH host and web server running. The desktop office can be closed. Disconnected views mark state as unknown and resync on return. Revoke individual devices or stop the whole room at any time. Rooms expire after two hours and do not survive restarts.

#### Room and characters

Choose a team and open **Office** in the workbench. Both the pixel and 3D views place one desk per member, including the leader, with up to 20 members per floor. Desks rearrange when members join or leave. For teams larger than six, use the member count to find anyone across floors. Select a desk to see its current task and open that member’s existing chat. Status counters cycle through active members and outstanding approvals or replies. Moving envelopes indicate live delegations on this floor.

Use the area selector to visit the desks, coffee bar and sofas, meeting rooms, balcony, library, sky garden and discussion area. Choose **Pan** or hold Shift while dragging to move around. Double-click to reset the current shot. Only active work or background jobs keep members seated. In 3D, idle members can walk over to a colleague, wave, shake hands, nod or jump for a high five. A task or approval interrupts the greeting. These local animations never send messages or trigger model calls.

Custom GLB models can include **Wave**, **Nod**, **Handshake** and **HighFive** clips. Both participants need a matching animation for contact gestures. Models without compatible clips can acknowledge a greeting with a small bow.

For a custom character, select a member in 3D, choose **Customize office**, import a single uncompressed GLB 2.0 file up to 8 MiB with embedded PNG/JPEG textures, preview it and save. Use a forward-facing (+Z), upright (+Y) model with in-place **Idle**, **Walk** and **Sit** (or **Typing**) clips. Missing clips fall back to a still pose, bouncing travel or standing work. Imported models use their own clips. Restoring the built-in character preserves the previous style and portrait. Models stay in the plugin's team storage.

When uploading over a remote connection, follow the progress in **Customize office**. If the transfer stops, keep the preview open and select **Save** again after reconnecting. When loading fails, select a name in the warning to locate the desk and choose **Retry**. If GLB data is still incomplete, choose **Customize office** and **Replace GLB**, select the original file and save. You can keep your current character until the replacement succeeds.

**Move a member.** In the 3D or pixel office, click an idle character or their nameplate, then click an open spot on the floor. A green marker previews the destination. Click another member to switch, or press **Esc** or **Cancel** to stop choosing a spot. With animation paused, the move is immediate. Dragging empty space in 3D still controls the camera. Leave close-up or customization mode before moving a member.

The member stays there until you move them again, click **Resume roaming**, or they need to return to work. Members with unread replies can also move without marking the replies as read. Placement is local to the current office layout and resets when you leave the office or switch floors or view types. It does not reassign desks or start a task.

New teams start in 3D. Existing teams keep their saved view. Select a desk and choose **Close-up** to follow a member. In **Customize office**, choose a 3D character, hairstyle, accessories, and colors for the selected desk. Choose **Use team style** to clear the individual override. You can preview and save a pixel or 3D view, harbor, forest or space setting and character set for this team. Drag to rotate the 3D camera, scroll or pinch to zoom and double-click to reset. Devices without WebGL 2 fall back to the pixel view. Lighting and pause are temporary viewing controls.

Select a desk and upload a transparent PNG or WebP (up to 8 MB). Use a square portrait or a horizontal strip of 2–8 equally wide frames. Choose the frame count before uploading. The client rescales the artwork into a small PNG atlas stored with the team's DSH data. The same image appears in the desk details in 3D and as the character in the pixel view. Resetting a character leaves other teams and role avatars untouched.

> Web/Desktop profile flags, Mainland China mirror, isolated local build, and lossless `0.6.x` migration are in [Quick Start & Upgrade](#quick-start--upgrade).

---

## Remote chat

Install the same plugin version on both DSH hosts and restart them. Open **Role Team → Remote chat**. The connection and routing design draws on [dsh-mqtt-bridge](https://github.com/KRTLowe/dsh-mqtt-bridge/tree/917af8dd0bcf658e68856d9b11d250ee0283ce9d/lib). This role protocol uses its own wire format. No separate bridge installation is needed. Session aliases and group codes from that plugin are incompatible.

1. Configure the same trusted `mqtts://host:8883` broker on both hosts, enable it and save. Each enabled role opens one connection. Allow subscriptions to the role's own `dsh-role/v1/inbox/<address>` and publication to contacts' inboxes. Keep clocks synchronized. Plain MQTT is limited to `127.0.0.1` for local testing.
2. Choose an existing role and enable remote chat. Verify and exchange full addresses through a trusted channel, then add each other to the allowlist. Send when online. Receipts count actual recipient acknowledgements. Presence expires after about 65 seconds without a heartbeat. There is no offline mailbox.
3. Groups require 3–8 members. Expand each contact and grant group access mutually. Create a group and expand the member list to copy its invitation. Share it privately with each member for explicit joining. The invitation contains the name and all member addresses.
4. Automatic replies are off by default. On the receiving role, grant Remote Agent replies to the sender (all other members for groups) and select a nonzero turn limit. Send with 0 for manual delivery or 1–6 for one speaker per turn in address order. Enable both endpoints for a back-and-forth exchange. Each role can spend 1–30 model calls per rolling 24 hours, default 6. Failed or cancelled attempts count. Disable the role to stop communication.

The address is created on first use and survives renames, new coaching sessions and restarts within the same DSH storage and credential store. Copying role Markdown does not transfer identity. Deleting a role removes its chat records and key. Protect the DSH data and credentials. DSH credentials hold the broker password and role private keys. Each recipient gets a separate libsodium box. The broker sees addresses, lengths and timing. The local history keeps the most recent 120 messages per role across conversations.

Remote messages stay separate from training and memory. Automatic replies send the role name, summary and up to six messages from that conversation to the configured model. Review the summary for sensitive information before granting access. Peers cannot use tools, files, commands, workspaces or session creation.

## Why `dsh-role-team`

Multi-agent engineering is not magic that makes a model smarter on a single isolated question. Given the same SOP, one strong model can score just as high on a single self-contained problem.

We engineered `dsh-role-team` to solve **three physical walls** that single-window prompting and conventional subagent trees inevitably hit in serious, long-running work:

1. **Quadratic reread tax & self-anchoring in one window** — Over `T` turns, re-reading prior history grows roughly as `½T²`. Stuffing dozens of rules dilutes attention ([RAG-MCP](https://arxiv.org/abs/2505.03275) measured tool-selection accuracy collapsing to **13.6%**). Worse, an agent that just defended a design in-thread is anchored by its own prior tokens; asking it to "now be a ruthless reviewer" rarely produces a real veto. True review requires an **isolated specialist that never saw the pitch**.
2. **Silent memory poisoning in auto-managed vector DBs** — Background auto-extractors cannot separate permanent engineering invariants from one-off migration workarounds. In blind cross-project poisoning tests, auto-extracted workarounds dropped both tested model tiers to **0/6**.
3. **Lifecycle lock-in & `O(N²)` chatter in subagent trees** — Parent-bound subagent trees destroy every child when the parent resets, forbid mid-flight org edits, and block direct human intervention. Flattening a dozen peers on a coupled codebase creates `N(N-1)/2` peer channels that devolve into message storms and file overwrites.

---

## Local-First Markdown Roles & Human-Gated Memory

`dsh-role-team` **deliberately rejects black-box vector databases** and forbids silent background memory writes during execution. Every specialist lives on disk under `~/.dsh-role-team/roles/` as plain Markdown files you can version in Git and edit in VS Code or Obsidian:

```text
~/.dsh-role-team/roles/red-team-reviewer/
├── role.md            # Pinned static prefix: contract, explicit non-goals, default model & effort
├── memories/          # Scenario-triggered cards: lightweight catalog only, loaded on demand via skill
│   ├── ev-and-cognitive-biases.md
│   └── staged-gates-and-red-flags.md
└── snapshots/         # Automatic read-only snapshots: 10-version rollback & auto-fallback on syntax error
```

Here is what an actual role contract and an on-demand memory card look like (from the bundled [5-Role Starter Pack](examples/starter-roles/README.md)):

```markdown
<!-- role.md: define both what the role owns AND what it must never touch -->
---
id: red-team-reviewer
name: Red-Team Reviewer
summary: Adversarial feasibility gatekeeper with formal NO-GO veto power backed by first-hand evidence.
---
You are the team's Red-Team Reviewer. Challenge fragile assumptions with worst-case stress tests.
Never edit production code directly — reject or condition proposals with verifiable acceptance thresholds.
```

```markdown
<!-- memories/mvp-scope-and-veto.md: only the `when` trigger sits in the catalog; body loads via `skill` on match -->
---
id: mvp-scope-and-veto
title: Minimal viable alternatives after engineering veto & baseline QA
when: Reviewing data-driven MVP scope, exercising an engineering veto, or defining release gates
scope: role_long_term
---
1. Work backward from the user's decision: veto the unsupported claim, not the entire problem...
2. Separate local unit checks from live-environment verification and report both honestly...
```

- **On-demand recall, zero bloat tax**: In a 400-card benchmark, specialists loaded only **12.7%** of cards on average, cutting prompt memory cost by **80%–83%**.
- **Humans decide *what* survives; the model drafts the Diff**: Execution turns never silently mutate long-term memory. After a task, coach the role 1-on-1 in plain language ("keep the idempotency rule; drop today's migration workaround"), review a crisp **line-by-line Diff**, and approve. On the same memory-poisoning suite, compliance jumped from **0/6 → 6/6**.

![Plain-text Markdown role library and 1-on-1 coaching diff review](docs/assets/en/role-library.png)

---

## Federated Multi-Root Runtime & Live Workbench

`dsh-role-team` runs on a **federated multi-root architecture (`federated-roots-v1`)** that strictly decouples **organizational topology** from **session lifecycle**:

```text
Parent-Bound Subagent Tree                    Federated Multi-Root (federated-roots-v1)
──────────────────────────                    ──────────────────────────────────────────
  [Root Leader Session]                       Org Graph (hot-editable):  L1 ──► L2 ──► L3
     ├── subagent A  (dies if root resets)                                │      │      │
     └── subagent B  (no mid-flight reparent) Host Native Root Sessions: [S1]   [S2]   [S3]
                                              (peer-equal, native MCP, live @mention, rotate 1 seat)
```

Every seat executes as a peer-equal native DeepSeek Harness root session—zero parallel runtimes, full native MCP tools and permission controls. That single decoupling unlocks **7 practical workbench workflows**:

- **Step into any layer live — without split-brain** — Watch seats in parallel columns and message any seat (`queue` or `steer`) without relaying through the leader. Read-only chats create zero noise upward or downward; if a direct chat modifies workspace files, the host passively delivers a 1-hop `[Silent Sync]` memo to the direct supervisor without waking an idle manager or disturbing the root leader.
- **Per-role models & 4-state pure-async workbench** — Pair frontier reasoning models on architects/reviewers with fast coding models on implementers. The workbench surfaces 4-state live indicators, true-idle completion dots, synchronized spinners for active private subagents and background commands (`ctx.jobs`), and 1-click pending-approval jump portals.
- **Scoped locks, in-place role rebind & 1-click unarchive** — A busy branch never freezes the whole org: idle seats still add members, rename, rebind roles in place, reset, or edit briefs. Live drag-reparenting and leader handoffs undo in 1 click, and archived teams restore cleanly (`unarchiveTeam`).
- **Surgical single-seat interrupt + 1-click team stop** — Pause and redirect one off-track specialist while siblings keep shipping (**>1/3 faster** and **~50% cheaper** than restarting the team), or halt the entire team in 1 click (`interruptTeam`), cleanly killing background `ctx.jobs` OS processes with zero zombie delegation edges.
- **One-click logical seat rotation** — Archive a noisy seat's history and boot a clean next generation seeded only with its long-term role memory, handoff notes, and active delegations.
- **One-click Task Board dispatch (`dispatchTask`)** — Turn any manual `pending` task on the board into a live tracked delegation with 1 click; normal settlement automatically marks the task `completed`.
- **Ad-hoc Temp seats promoted in place** — Spin up a temporary specialist mid-project without polluting your role library; click **Promote to Role** if it earns reuse (cross-project compliance **`0/9 → 9/9`**).

![Visual multi-layer organization tree editor with live reparenting and team panels](docs/assets/en/org-tree.png)

---

## Under the Hood: Architecture & 7 Core Runtime Mechanisms

In `dsh-role-team`, 13 concurrent agents do **not** coordinate through unstructured chat. All delegation, write-scope accounting, fan-in settlement, brief propagation, compaction recovery, and live role upgrades are governed by a **host-persisted control-plane state machine** inside DeepSeek Harness.

![dsh-role-team federated multi-root runtime architecture embedded natively in DeepSeek Harness](docs/assets/en/architecture.png)

Models interact with a minimal surface of structured host primitives while the runtime enforces every invariant underneath:

```ts
// 1. Pure-async delegation & handoff: end your turn after delegating; the host handles fan-in, staged wave buffering, and straggler wakeups automatically
send_message({
  agent: "backend-lead",
  intent: "assign",                     // assign | handoff | question | report | notice
  scopes: ["src/payments/ledger.ts"],   // optional; works for file paths, page slugs, tickets, or SOP IDs
  independent: true,                    // optional; bypasses current batch barrier for long-running work
  message: "Refactor idempotent payment ledger and add edge-case tests"
})

// 2. One-click Task Board dispatch (Host RPC): turns a pending manual task into a tracked delegation that auto-completes on settlement
dispatchTask({ runId, taskId, message: "Implement idempotent ledger and edge-case tests" })

// 3. Two-level briefs: both Team Charter (L1+L2) and Group Briefs (manager + direct reports) stay strictly 1-hop with manager self-claimed scopes
update_team_charter({ text, expectedHash })
update_scoped_brief({ text, ownScopes: ["src/payments/index.ts"], expectedHash })
```

Each of the 7 mechanisms below was engineered from real failure modes surfaced during multi-model stress runs (see all 10 formal equations and data verdicts in [`docs/FEDERATION-COLLABORATION-THEORY.md`](docs/FEDERATION-COLLABORATION-THEORY.md)):

### 1. 1-Hop Department Encapsulation (`canDelegate` 1-Bit Wall)
- **Failure mode**: At 3–4 layers, multiple departments (Finance, Ops, Core Eng) may each employ a "Developer". Bubbling descendant titles up to the root leader causes cross-department misrouting and re-inflates top-level context.
- **Mechanism**: The host strictly caps visibility at 1 hop—projecting direct reports plus a single bit (`canDelegate: boolean`) indicating whether a report manages a subtree, never descendant titles, headcount, or statuses. A department's outward contract belongs exclusively to its manager's `role.md`.
- **Verified effect**: Eliminated cross-department misrouting on 4-layer Jinja (**`851/851`**) and cut root leader peak context **9×–18×** (`38.4k` vs `696.4k`).

### 2. Optimistic Shared-Workspace Concurrency (Tri-State Scope Ledger)
- **Failure mode**: Standalone task boards had **0/6** model adoption (models follow the shortest tool path); global file locks deadlock fleets; Git worktrees break outside pure coding (docs, spreadsheets, enterprise approvals).
- **Mechanism**: Scope semantics are **tri-state** (`Unknown ≠ Unowned`, `Claimed`, `Released`). Optional `scopes` ride inline on `send_message` and `update_scoped_brief(ownScopes)`, and are symmetrically rendered to recipients. Overlaps trigger non-blocking soft warnings (`scopeConflicts` / `subtreeScopeConflicts`, never leaking hidden grandchildren). Four crash modes—**stream disconnect, runtime error, seat rotation, and dismissal**—auto-release scopes and alert the manager (honestly never auto-reverting partial disk writes).
- **Verified effect**: Cookiecutter cross-seat conflicts dropped **`6 → 0`**; **4/4** non-code enterprise approval SOPs ran with zero unauthorized writes and **-22%** wall time.

### 3. Pure-Async Host Control Plane: Staged Wave Box, Straggler Guard, Question Coalescing & Cross-Turn Obligations
- **Failure mode**: Synchronous wait tools pin managers inside open turns; buffering early child reports inside session `inbox.nextStep` lets mid-wave questions or human chats drain them prematurely; scheduled middle-manager jobs emit useless "dispatched" reports before children finish; and a single 2-minute straggler stalls two 25-second siblings.
- **Mechanism**:
  - **Pure async + host-owned staging box (`stagedReports`)**: Federated collaboration drops synchronous `wait_agent` completely (retaining it only when a seat runs its own native private subagents); managers delegate and go idle. Completed barrier reports park in a host-persisted `stagedReports` box completely detached from the session inbox—immune to drain from mid-wave questions or human chats—and flush in one batch when barrier edges reach zero. Known long tasks set `independent: true` to bypass the barrier.
  - **Finite scale-aware straggler guard**: For unexpected stragglers (or weaker models that omit `independent`), the host runs the scale-aware window:
    ```text
    W(k, d₁) = clamp( min(180s / k, 2 × d₁), 30s, 180s )
    ```
    where `k` is the number of waiting fast completions and `d₁` is the first fast completion's duration (clamped between `30s` and `180s`). Early wakes fire **only when new child deliveries arrive** (capped at 3 per wave; never waking on an empty clock).
  - **1.5s question coalescing, cross-turn obligations & live activity**: Non-urgent upward questions to an idle supervisor coalesce in a **1.5s fixed-deadline window** with **0ms human/urgent preemption** (measured `5ms`). A durable cross-turn schedule obligation table (`pendingSchedules`) holds middle-manager scheduled reports until children settle so supervisors deliver real consolidated reports instead of "dispatched" placeholders. Both **`ctx.jobs` background commands** and **live native private subagents** are integrated as first-class busy/settlement/interrupt state.
- **Verified effect**: On 13-seat Jinja after the host-kernel refactor, total messages dropped **`462 → 81` (-82.5%)**, leader turns dropped **`81 → 16` (-80.2%)**, and KV cache hit **`99.14%`**; fast-batch A/B delivery dropped **`134.69s → 33.72s` (-75.0%)**; an untagged `115s` slow task woke at **`49.10s`** (`-40ms` error); **0** false wakes across 4-layer 13-seat Cookiecutter.

### 4. Turn Causal Isolation & Delivery-Boundary Honesty
- **Failure mode**: With end-of-turn auto-delivery, a peer pinging "is staging ready?" right after a worker drafts a 3,000-word report turns the closing output into `"OK"`—swallowing **18** reports in pre-isolation logs. Meanwhile, forcing models to emit strictly 0-byte empty text after an upward question caused polite `"Waiting for reply"` fillers to close delegations prematurely.
- **Mechanism**: Queue routing follows strict causal authority—**only downward control (`child`) and urgent interrupts (`urgent: true`) may `steer` mid-turn**; **normal upward reports/questions and sibling messages targeting a busy seat always queue to `followup` (next turn)** without disrupting an active supervisor. The fragile "0-byte empty text after questioning" convention is removed: closing filler text after an upward `question` with no subsequent work tools keeps the delegation open. Whenever undelivered closing text is extended by a valid `next-step` message, the host injects an explicit **delivery-boundary notice** so the model carries forward valid findings cleanly.
- **Verified effect**: Swallowed closing reports dropped **`18 → 0`**, and false question-filler closures dropped to **0**.

### 5. Static Prefix Pinning + 1-Hop Two-Level Briefs
- **Failure mode**: Rewriting the system prompt on every requirement change invalidates the entire KV prefix cache (`10×` uncached input spike), while broadcasting global updates directly to L3/L4 leaves floods leaf specialists with cross-department noise and creates dual-voice conflicts against their direct manager's instructions.
- **Mechanism**: Brief structure scales with depth—none for solo, Team Charter only for 2-layer squads, and strict **1-hop separation** at 3–4 layers: **Team Charter is strictly visible only to `L1 + L2` (`leader + direct reports`)** (leader-exclusive write), where L2 managers digest and translate group-relevant constraints into their **Group Brief** (strictly 1-hop, `manager + direct reports` only). Persist-before-dispatch eliminates read races, and every update appends as a lightweight tail delta.
- **Verified effect**: Across **8 consecutive brief rewrites**, real KV cache hit rate held at **93.3%–94.1%** (vs 85%–88% mutating prefixes), cutting uncached input cost by **40%–60%**.

### 6. Control-Plane Compaction Immunity + Dual-Track Card Recovery
- **Failure mode**: Context compaction drifts org state and creates a "false memory blind spot" where summaries say "consulted payment rules earlier" while the exact clauses are gone—yet blindly re-injecting every historical card triggers compaction loops.
- **Mechanism**: `SeatState = ControlPlane (host-persisted, rebuilt losslessly) ⊕ WorkingMemory (compactable)`. Evicted `role-exp-*` cards recover on **two tracks**: **in-turn small cards (`≤1,500` chars)** re-inject verbatim; **cross-turn or oversized cards** emit lightweight re-read cues naming which cards were shadowed until reloaded via `skill`.
- **Verified effect**: **0 tokens** overhead when uncompacted; lossless SOP survival without compaction thrashing.

### 7. Same-Generation Prefix Immutability + Zero-Click Live Role Evolution
- **Failure mode**: Editing a role mid-flight shouldn't force manual refreshes across 8 seats or wipe out cached prefixes—nor leave stale same-name cards shadowing updated rules or losing to default `system > user` instruction hierarchy.
- **Mechanism**: The initial static prefix `P₀` stays **0-byte mutated** for the entire generation, anchored by a tiny static delegation clause granting host `<role-upgrade-delta>` notices override precedence. Saving updated `role.md` or `memories/*.md` on disk auto-appends exact hash-diffed tail notices on the next turn—red-lining stale same-name cards, inlining `≤3K` updates, forcing `skill` reloads on oversized (`14KB`) cards, emitting **0 noise** on untouched seats, and replaying cleanly from `P₀` after `/compact` or `CONTEXT_WINDOW_EXCEEDED` retries.
- **Verified effect**: Live Codex upgrade compliance jumped **`0/4 → 4/4`** with **0** stale rule carryover, **`83.4%–94.4%`** cache hit, `14KB` tail rule hit via a 2nd `skill` read, and **`4/4`** post-`/compact` survival.

---

## Benchmarks & Honest Scope

All numbers below come from isolated-host runs with deterministic external graders and independent re-judging (`0` cherry-picking), backed by **1,431** passing automated tests with **3** skipped (53 test files). Raw ledgers, failure breakdowns, and reproduction scripts live in [`docs/BENCHMARKS.md`](docs/BENCHMARKS.md).

### A. Multi-Layer Topology Scaling

| Benchmark | Topology & Model | Pass Rate | Wall Time | Key Telemetry |
|---|---|---:|---:|---|
| **Commit0 Jinja** *(851 tests)* | Trained Solo (Codex) | `493/851` | `50.0 min` *(cap)* | Hit single-window quadratic reread wall |
| **Commit0 Jinja** *(851 tests)* | 2-Layer Flat 13-Seat (Codex) | `851/851` | `31.0 min` | `115` peer messages (flat chatter storm) |
| **Commit0 Jinja** *(851 tests)* | **3-Layer 13-Seat (Codex)** | **`851/851`** | **`19.9 min`** | **-85% peer chatter** (`17` msgs), **-23.5% raw tokens** vs solo |
| **Commit0 Jinja** *(851 tests)* | **3-Layer 13-Seat (DeepSeek 4.1 Flash `low`)** | **`851/851`** | `32.9 min` | Natural stop, **`99.14%`** KV cache, total msgs **`462 → 81` (-82.5%)**, leader turns **`81 → 16` (-80.2%)** |
| **Commit0 Jinja** *(851 tests)* | **4-Layer 13-Seat (DeepSeek)** | **`851/851`** | `32.4 min` | Root leader peak **`38.4k`** vs solo `696.4k` (**1/18** load) |
| **Commit0 Cookiecutter** *(367 tests)* | **4-Layer 13-Seat (Codex)** | **`367/367`** | **`6.61 min`** | **`93.6%`** cache hit, **`0`** write conflicts, **`0`** false wakes |
| **Commit0 Cookiecutter** *(367 tests)* | **4-Layer 13-Seat (DeepSeek 4.1 Flash `low`)** | **`367/367`** | **`6.40 min`** | Only **`104`** requests, leader **`4` turns / `0` idle spins**, **`97.49%`** cache |
| **AutomationBench** *(81 non-code office ops)* | **3-Layer (DeepSeek 4.1 Flash `low`)** | **`81/81 (100.0%)`** | **`16.22 min`** | **4/4 full sweep** (+3 vs RC2 Codex `78/81`, **12.8% faster**), **`91.46%`** cache, `0` protocol violations |
| **Multi-Repo SWE** *(12 independent)* | **2-Layer 13-Seat (Codex)** | Matched solo | **`7.1 min`** | **3.6× faster** than solo (`25.7m`), **-36%–52%** weighted cost |

### B. Runtime Mechanisms & Governance Verification

| Mechanism Under Test | Baseline | With `dsh-role-team` | Verified Delta |
|---|---|---|---|
| **Pure-Async Host Kernel (`stagedReports` + 1.5s coalescing + `pendingSchedules`)** | `462` msgs / `81` leader turns | **`81` msgs / `16` leader turns** | **-82.5%** total msgs, **-80.2%** leader turns, **`99.14%`** KV cache, **`5ms`** human preemption |
| **Decoupled Fan-In (`independent: true`)** | `134.69s` *(stalled by slow seat)* | **`33.72s`** | **-75.0%** fast-batch time (`107.2s → 0.03s` buffer wait) |
| **Adaptive Straggler Guard *(untagged 115s slow)*** | Waits full `115s` | **`49.10s`** single wake | `-40ms` vs formula, **`0`** repeat nags, **`0`** false wakes at scale |
| **Zero-Click Role Evolution + `/compact`** | `0/4` new compliance | **`4/4`** *(Turn 3 & post-compact)* | **`0`** stale carryover, **`83.4%–94.4%`** cache, `14KB` tail reload |
| **Human Diff Gate vs Auto-Memory** | `0/6` *(poisoned cross-project)* | **`6/6`** | Zero silent disk mutation; 10-version rollback |
| **400-Card On-Demand `skill` Recall** | Full prompt load | **`12.7%`** avg loaded | **80%–83%** prompt token savings |
| **8 Consecutive Brief Rewrites** | `85%–88%` *(prefix rewrite)* | **`93.3%–94.1%`** | **40%–60%** lower uncached input cost |
| **Non-Code Approval SOPs & Seat Promotion** | Solo / blank temp seat | **`4/4`** zero breaches / **`9/9`** | **-22%** wall time; promoted seat reuse **`0/9 → 9/9`** |

### Honest Scope — When to Use Layers (and When NOT to)

There is no universal topology (forcing 3 layers onto 12 independent tasks slowed execution by ~40%). Pick the lightest structure that fits:

| Workload Profile | Recommended Setup | Rationale |
|---|---|---|
| Single-file edits, isolated bugs, static lookups | **1 trained role** | Faster and cheaper; on 1M-window models without compaction, solo also uses fewer weighted tokens |
| Independent parallel batches *(coupling `κ ≈ 0`)* | **2-layer squad** | Up to **3.6× faster** with zero unnecessary middle-management review tax |
| Coupled multi-module engineering *(10+ seats)* | **3-layer federation** | Best throughput-to-coordination ratio; crushes `O(N²)` peer chatter |
| Extreme root-leader relief or deep domain split | **4-layer federation** | Keeps top-level context minimal (**1/18**) while leaf specialists run conflict-free |

---

## Architectural Comparison

| Dimension | Single Agent + Skills | Claude Code Agent Teams | Cursor / Gas Town | LangGraph / CrewAI | **`dsh-role-team`** |
|---|---|---|---|---|---|
| **Runtime substrate** | Single thread | Coupled 2-layer processes | Isolated git worktrees | External Python graph | **Native peer-equal DSH root sessions** |
| **Concurrency guard** | None (serial) | Shared list + `.lock` files | Hard git branch split | Custom state locks | **Tri-state scope ledger + soft alerts** |
| **Non-code workflows** | High *(window-limited)* | Medium | Low *(bound to Git)* | High *(code-defined)* | **High** *(code, docs, spreadsheets, approval SOPs)* |
| **Memory governance** | Manual rules files | Static project docs | Repo / external scripts | Silent vector DB auto-write | **Local Markdown + human Diff gate (10 rev)** |
| **Live role evolution** | Restart or break cache | Restart / reopen session | Rebuild worker instance | Redeploy graph | **Immutable `P₀` + zero-click tail delta + compact replay** |
| **Effective org depth** | 1 | 2 *(flat)* | Flat worker fleet | Hard-coded graph | **Visual 1–4+ layers (1-hop encapsulated, live drag)** |

---

## Quick Start & Upgrade

- DeepSeek Harness `>=0.4.0-rc.1 <0.5.0-0` · Node.js `^24.22.3 || >=26.13.1`

```sh
npm ci
npm pack
dsh plugin --profile desktop add ./descart-dsh-role-team-0.11.0.tgz
```

Set **Training workspace** when creating a role or under **Defaults**. Choose an existing folder outside the role library. The plugin applies the folder on your next question, including chats in legacy automatic sandboxes. Start a new chat if a legacy conversation already has a different custom directory. The model receives a partial file listing and relevant text excerpts. PDF and Office documents require available document tools. Clear the field to give each new session its own folder.

### Organizing roles

Roles open in chat. Use the top-right profile button to show settings. Press and hold a role in the list for 0.4 seconds, then drag it onto another role to reorder or onto a group heading to move it. Even collapsed groups accept drops. Drop on **Ungrouped** to remove a role from its group. Releasing saves the change automatically. Press Escape or release outside the list to cancel.

Choose **Organize roles** beside the plus button or from the role menu to create, rename and reorder groups. Drag roles, use the group menu and arrows, or sort each group by name. Save to share the layout across windows using this library. Removing a group moves its members to Ungrouped and preserves their profiles and chats.

### DSH compatibility

Use model assignment in the team workbench to route members to different models and reasoning levels, save presets, or edit defaults across roles. Incoming replies and reports preserve the reading position. A new leader inherits the charter and group brief. This fork retains independent workspaces, avatars, self-study, coaching activity and encrypted remote chat.

Verified with DSH `0.4.0-rc.1`, `0.4.0-rc.2` and `0.4.1-alpha.1`. The host accepts later 0.4.x builds within the range. Recheck API compatibility on new releases. Update the active profile on the host and restart DSH. Keep the role library in place. To test another DSH release, pass its CLI entry point as the optional second argument below. The check needs pnpm and uses a temporary profile, synthetic roles and a loopback MQTT broker with no model calls.

```sh
npm run check:host -- ./descart-dsh-role-team-0.11.0.tgz ./node_modules/@deepseek-ai/dsh/lib/bin.js
```

### Coaching activity (0.7.0-dsh04.8)

Filter the chat by All, My chat, Study, Discussions or Corrections. Cards appear after the relevant turn. Filters only affect activity cards. The conversation and composer stay visible. Expand earlier activity or select the unread summary to catch up. Opening a card marks it read for the current role only. Either participant can mark all their own cards read.

- Expand a card to see questions, replies, reviews, excerpts and links. Disputed claims and completed corrections are labeled separately. Follow up appends a quoted record to the current draft. Only sending the draft calls the model. Displaying cards does not inject the activity log into model context.
- Turn off **Show role activity in coaching chats** in Defaults to hide the timeline and badges for one role. Visibility defaults to on. Self-study and automatic discussions still require separate opt-in.
- The view spans coaching sessions and retains the latest 32 study entries and 12 completed discussions per role. Existing notes are shown without inventing past review events. The summary counts unread records. Background work requires DSH to be running.

### Role avatars (0.7.0-dsh04.7)

Choose a picture when creating a role or open an existing role’s profile to upload, replace or remove it. Changes apply immediately in the role library, training conversations, team seats and role exchanges. Roles without a picture use their first initial in the role list. PNG, JPEG and WebP files up to 8 MB are center-cropped locally into 160 × 160 thumbnails.

With Wallpaper Engine chat avatars enabled, role replies use the role picture in the assistant avatar slot. The size, corner radius and repeat interval follow Wallpaper Engine. Clear the role picture to restore the default or model-specific assistant avatar. Your own avatar and ordinary DSH chats stay unchanged.

Thumbnails are keyed by role ID in the current DSH profile’s plugin storage. They stay out of role documents, snapshots and model prompts. Copying the role directory alone does not transfer avatars. Deleting a role removes its thumbnail.

### Independent role exchange (0.7.0-dsh04.6)

Enable **Allow role exchange** under **Defaults** for both roles. No team is required. The switch defaults to off.

- In a coaching chat, send a single line such as `/ask Reviewer: How can I verify the test results?` using the exact role name and 2–400 characters for the question. Or use **Start discussion** in Defaults. An empty recipient selects an opted-in role by specialty keywords. An empty question lets the sender choose a topic.
- Enable **Discuss when idle** for both roles to allow an exchange after ten idle minutes and six hours since either role last participated. Activity from either participant interrupts the background discussion. Self-study is optional. With self-study on, an automatically proposed question can share one undisputed public note and recheck its existing public search topic.
- The recipient answers and the sender reviews. A matching excerpt from another site and agreement on its interpretation are required to mark support or conflict. A disputed note is withheld for later review. Other results stay unverified.
- Both roles can inspect their latest 12 discussions under Defaults or ask about their last discussion in coaching. Automatic recall uses only relevant, corroborated findings. Disabling stops exchange and recall but keeps history. Deleting a role removes its discussions.
- Each discussion takes at most three model calls and one search. The rolling 24-hour limit defaults to three per role, adjustable from one to six. Sent, received, failed and interrupted attempts count. Both models can see public names and summaries, discussion content and public study evidence. Manual questions are never used as search queries. Exchange does not access private conversations, role instructions, manual memories or workspace files. Keep confidential information out of summaries and questions.

### Tasks and knowledge for independent roles

Open **Role settings → Tasks & knowledge**. Web study and local indexing have separate switches. Indexing, trusted domains and reports are opt-in. Existing study preferences are retained.

1. Save a dedicated workspace in Defaults. Enable workspace indexing, save, then scan now or wait for the next check. Polling defaults to five minutes. New and modified documents are hashed and deduplicated. Removed files leave retrieval, and changing folders changes the local search scope.
2. The local index accepts text PDFs, unencrypted EPUB, DOCX body text, XLSX and UTF-8 Markdown, TXT, RST, CSV and TSV. The old per-file byte and character cutoffs are removed. Text is decoded in ranges and PDFs are extracted by page. Each batch handles up to 16 changes. Binary parsers still need memory and enforce archive expansion safeguards. Increase the task timeout for slow documents. Hidden items, common credential names, external links and build folders are skipped. Scanned images need OCR elsewhere. Check the activity log for unreadable files and rescan after fixing them.
3. Search the library by model or keyword. Results include passages, page or spreadsheet row, revision and check time. Conflicting numeric values with matching labels and units are flagged and withheld from automatic recall until resolved by updating the documents and scanning again. Always check variants and operating conditions.
4. Create reports that repeat at intervals or daily at the DSH host’s local time. Run, pause or delete them individually. Each report can use up to three read-only lookups of recent or matching passages and four model calls. Reports have no shell, file-write or messaging tools. Verify cited evidence before use.
5. Optionally list trusted manufacturer domains. Search results on these domains and their subdomains can supply HTTPS page content and public PDF evidence. PDF requests go directly to the origin, exposing the host’s network address. Without domains the reviewer works from snippets. Topic planning remains automatic.

Identity and experience remain in the role document and memory cards. Knowledge and revisions use a SQLite database per role under `<library>.knowledge` alongside the role library. Recent activity and schedules remain in DSH storage. Protect the index like the source documents. Indexing runs locally. Chats and reports can send relevant excerpts to the configured model. Turning a source off retains data. Clearing study data removes that role’s index, activity, notes and preferences and pauses schedules. Original documents and prior chats remain.

### Personal bookshelf and independent reading

1. In **Role settings → Tasks & knowledge**, enable workspace indexing, save and scan. The role's shelf lists PDF, EPUB, DOCX, Markdown, TXT and RST books. Spreadsheets remain searchable reference material. The first scan rebuilds older indexes.
2. Only enable **Read and review while idle** if the selected model may process the whole folder. It is off by default for each role. Reading starts after ten idle minutes by default and takes one section or review every fifteen minutes. Choose a book to read a section or practice manually. Disable reading to pause without losing progress.
3. The reader follows EPUB spine order, PDF bookmarks, headings and text order. Long or untitled sections are split into lessons of at most 6,400 characters and 24 passages. Each model call gets one lesson, previous summaries and up to three relevant extracts from other books on this shelf. Notes with matching quotes and progress are saved together. Interruptions and errors retry with backoff. Identical copies in one workspace share progress. Revised content starts fresh and removing the last copy drops its notes on the next scan. Backups include the index and progress. Enable reading again after restore.
4. The shelf counts completed books, studied sections, pending reviews and retained sections. Fill-in-the-blank checks use intervals of 1, 3, 7, 14 and 30 days. A miss resets the interval to one day. Two consecutive correct scheduled reviews mark a section retained. Early practice does not add credit. This estimates performance on sampled questions and does not train the underlying model.
5. Ask a role to summarize a book by filename and cite the evidence. Citations use the filename, detected headings and physical PDF page numbers starting at one. Other formats use section, paragraph or line anchors. Review possible disagreements between editions and conditions before relying on any generated interpretation.
6. **Check for updates online** is separately opt-in. Each pass can search for one recognized public standard or predefined subject. Search providers receive a constructed query. The selected model can see facts from the book and search evidence. Updates and sources stay separate from the book. Search and extra model calls may incur charges.

### Self-study for individual roles

Check **Self-study** under **Defaults** for any individual role. The switch saves immediately and defaults to off. No team or manual topic entry is needed. **Study now** starts a manual pass with a one-minute cooldown.

- DSH checks each minute. One task runs per role with a global cap of two. The default is ten minutes of role-specific idle time and six hours after success. Failures and interruptions back off from five minutes to three hours. Requests already sent may incur charges.
- The model plans public queries from the role name and summary or the first 600 characters of role instructions if there is no summary. Filters reject common paths, contact details and secret formats but cannot identify every confidential detail. Leave this off for sensitive roles. The planner does not receive raw questions, manual memories or workspace files.
- While enabled, new human questions in individual coaching chats are classified locally per role. Up to 24 records contain only category IDs, fingerprints of matched public topics and timestamps. Past chats, other roles, team debriefs and other apps are excluded. Switching off pauses collection.
- Directions need at least two questions within 30 days. Recent and frequent directions carry more weight. Up to three category labels or existing public topics inform the next plan. A shift can reprioritize two topics even when all eight slots are full. **Clear preference history** keeps the notes and requests a fresh plan on the next pass.
- Each pass searches one topic through DSH and checks up to eight search excerpts using the role’s default model, saved selection or host default. Background search credentials are required. Search and model calls can incur charges. Topics expand every three rounds up to eight, and are replanned when the role description changes.
- Each topic rotates through discovery and two review passes. Older cards are reviewed first. A correction requires matching excerpts from two distinct sites. Disputed notes are withheld. Expand a note for sources and its previous finding. Verify product decisions against primary manuals.
- The latest 32 web notes remain available in the quick view. Older notes remain searchable in the archive. Coaching can recall up to four matching passages. When trusted domains are set, automatic corrections also need primary text evidence.

<details>
<summary>Build and test from a local checkout (isolated loopback profile, zero touch to ~/.dsh)</summary>

```sh
npm ci
npm run build
(
  export DSH_HOME="$(mktemp -d)"
  archive=$(npm pack --ignore-scripts --silent --pack-destination "$DSH_HOME")
  ./node_modules/.bin/dsh plugin --profile web add "$DSH_HOME/$archive" --ignore-scripts
  ./node_modules/.bin/dsh web --host 127.0.0.1 --port 0 --no-open
)
```

</details>

- **Starter Roles**: Ready-to-adapt Markdown role templates & 10-minute coaching walkthrough live in [`examples/starter-roles/README.md`](examples/starter-roles/README.md).
- **Lossless `0.6.x` Coexistence & 1-Click Migration**: Existing `0.6.x` subagent teams keep opening alongside federated teams with zero forced migration. Open any legacy team menu and click **Copy team lineup** to clone your formal hierarchy, strategy, and per-role models into a fresh federated draft.

---

## Deep Dives, Formal Theory & Docs

| Track | Documents | What You'll Find |
|---|---|---|
| **Engineering Deep-Dives (EN & ZH)** | [Part 1 (EN)](docs/articles/01-roles-memory-and-layers.en.md) · [Part 2 (EN)](docs/articles/02-runtime-mechanisms-under-the-hood.en.md)<br />[上篇 (ZH)](docs/articles/01-roles-memory-and-layers.zh-CN.md) · [下篇 (ZH)](docs/articles/02-runtime-mechanisms-under-the-hood.zh-CN.md) | Best conceptual entry point: failure-driven causal walkthroughs with 17 minimalist diagrams |
| **Formal Theory & Laws** | [10 Equations of Multi-Layer Federation](docs/FEDERATION-COLLABORATION-THEORY.md) · [5 Federation Iron Laws](docs/FEDERATION-IRON-LAWS.md) | Formal cost, Amdahl, optimal depth, 1-hop encapsulation, straggler & hot-evolution models + edge-case matrix |
| **Architecture & APIs** | [Architecture Design](docs/DESIGN.md) · [Temporary Seats](docs/DESIGN-v0.5.0-TEMPORARY-SEATS.md) · [Host Runtime & RPC API](docs/HOST-API.md) | Cordis plugin hooks, persisted tables, control-plane tool contracts & bidirectional RPC specs |
| **Benchmarks & Repro** | [Full Benchmark Ledger](docs/BENCHMARKS.md) · [Evaluation Protocol](docs/EVALUATION.md) · [Reproduction Guide](benchmarks/README.md) | Complete raw timings, token ledgers, cache rates, failure samples & runnable harnesses |
| **Starter & Community** | [5-Role Starter Pack](examples/starter-roles/README.md) · [Changelog](CHANGELOG.md) · [简体中文 README](https://github.com/DescartHsu/dsh-role-team/blob/codex/dev/README.zh-CN.md) | Ready-to-clone role templates, release history; join [Discussions](https://github.com/ZhangjiaxinGZS/dsh-role-team/discussions) or open [Issues](https://github.com/ZhangjiaxinGZS/dsh-role-team/issues) |

**Release cadence & contributions**: Non-blocking fixes batch on `main` for scheduled releases; critical regressions ship immediately. Bug-fix PRs are always welcome—please open an Issue or Discussion before large structural changes.

[MIT License](LICENSE) © 2026 ZhangjiaxinGZS · *Independent community plugin built for DeepSeek Harness; not officially endorsed by DeepSeek.*

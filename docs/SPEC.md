# Blitz Soccer Bot — Classic Mode 3v3 Specification

Fetched from Discord server `1586305180650053645` (`#mechanism`, channel `1586305396631539796`) and `Blitz_Soccer_Bot_-_New_Mechanism.docx`.

## 1. Match Setup & Lobby
- `/create mode:<Classic|Knockout> [size:<3v3|5v5>] [type:<Casual|Tournament>]`: Creates a new match lobby in the channel (caller is the Host; defaults to `3v3` and `Casual`). In `Casual` mode, striker shots and GK guesses are shown; in `Tournament` mode, striker shots and GK guesses across shooting, saving, and shootout are hidden (while tracking Tournament stats).
- `/join`: Players join slots 1–6 (`Team 1: 1=ATK, 2=MID, 3=DEF`, `Team 2: 4=ATK, 5=MID, 6=DEF`).
- Before 6 players join:
  - Joined players cannot `/leave`.
  - `/livescore` does not display a scoreboard.
- At 6 players:
  - Bot automatically posts the `/livescore` message (lineup embed + generated scoreboard card).

## 2. Team Management
- `/swap player1:<1-6> player2:<1-6>`:
  - Pre-match (`READY`) or during the 2-minute Half-Time break only (blocked mid-game during `IN_PROGRESS`).
  - Host: intra-team or inter-team pre-match; only intra-team during half-time.
  - Captain: can only swap within their own team (no inter-team swaps).
- `/cc team:<1|2> pos:<ATK|MID|DEF>`: Host changes a team's captain.
- `/ctn team:<1|2> name:<name>`: Host can rename either team; Captain can rename only their own team.
- `/sub pos:<ATK|MID|DEF> player:<@in>`:
  - Captain only, on their own team.
  - Allowed at any moment once the 6 players are set / during the match.
  - A substituted player cannot be substituted again (neither subbed back in nor subbed back out).

## 3. Match Control
- `/yeet`: Host or Server Admin initiates match cancellation with Yes/No confirmation buttons.
- `/toss`: Host or Captain triggers coin toss; winning captain chooses **Centre** (1st half kickoff possession) or **Side** (2nd half kickoff possession).
- `/start`: Host starts the match; bot pings all 6 players:
  `<@ATK1> | <@ATK2>`
  `<@MID1> | <@MID2>`
  `<@DEF1> | <@DEF2>`

## 4. Match Flow & Kick-Off
- **28 turns total**: 14 turns in 1st half (`1'` to `45'`), **2m Half-Time break** (`swap` intra-team only + `sub` allowed), 14 turns in 2nd half (`46'` to `90'`).
- **Kick-Off (Updated Mechanic)**:
  - Kicking-off team's Attacker (`ATK`) chooses **Pass to MID** or **Pass to DEF** (opponent does not act).
  - Pass to `MID` -> `MID` vs opposing `MID`.
  - Pass to `DEF` -> `DEF` vs opposing `ATK`.

## 5. Matchups, Options, Keep Mechanics & Interceptions
- **Tackle Rule (all matchups)**:
  - Facing player always has `Tackle` unless carrying a **Warning Card**.
  - `Tackle` vs carry/hold (`Dribble`, `Keep`, `Steam Through`) -> Facing player wins possession.
  - `Tackle` vs pass/shot (`Pass...`, `Long Shot`, `Timed Shot`, `Through Pass to DEF`) -> **Foul!** Tackler receives a **Warning Card** (no more tackles for rest of match), and fouled team receives **Free Kick** (midfield/defensive zone) or **Penalty** (attacking zone).
- **Same-Option Interception**:
  - If both players pick the same non-Tackle option, the facing player intercepts and wins possession.
  - Updated Interceptions:
    - DEF's `Long Shot`/`Timed Shot` intercepted -> DEF takes **2 turns to return** to defense.
    - MID's `Long Shot` intercepted -> `DEF` vs `ATK`.
    - MID's `Dribble` intercepted -> `DEF` vs `MID` (Midfield Zone DEF Possession).
    - DEF's `Dribble` intercepted (in attacking zone) -> `DEF` vs `DEF` (branching outcomes).
    - MID intercepts in defense zone -> `Dribble`, `Pass to DEF`, `Long Pass to ATK`, `Keep` (ball goes to DEF).
- **Keep Upgrades**:
  - `ATK` `Keep` -> stays with `ATK`, next turn `Keep` becomes `Timed Shot` (5 shots).
  - `MID` `Keep` (in `MID vs MID`) -> stays with `MID`, next turn `Keep` becomes `Through Pass to DEF`.
  - `DEF` `Keep` (in `DEF vs ATK`) -> stays with `DEF`, next turn `Keep` becomes `Steam Through` (advances into `DEF vs MID`).
  - `MID vs DEF`: `Keep` lays off to own `ATK` (`ATK vs DEF`).
  - `DEF vs MID`: `Keep` concedes possession to opposing `MID`.
  - `DEF_ATTACKING vs DEF` (Updated): `Keep` retains possession for `DEF` (does NOT pass to ATK).

## 6. Shooting, Free Kick, Corner Kick & Penalty
- **Shot Catalog**:
  - Base 5: `Top Right Corner`, `Bottom Right Corner`, `Top Left Corner`, `Bottom Left Corner`, `Centre`.
  - 6 shots (MID Dribble / Attacking DEF Dribble): Base 5 + `Chip Shot`.
  - 7 shots (ATK Long Shot): Base 5 + `Chip Shot`, `Finesse Shot`.
  - 10 shots (ATK Dribble): Base 5 + `Chip Shot`, `Nutmeg the GK`, `Finesse Shot`, `Outside the Foot Shot`, `Flair Shot`.
  - 5 shots (MID Long Shot / ATK Timed Shot / DEF Long Shot): Base 5.
- **Save Resolution (3 tries by opposing DEF)**:
  - Saved on 1st or 2nd try -> DEF wins possession (`DEF vs ATK`).
  - Saved on 3rd try -> **Corner Kick** for attacking team.
  - All 3 misses -> **GOAL!!**
- **Free Kick**: Captain picks shooter (`ATK`/`MID`/`DEF`); 4 options (`Curve Free Kick`, `Knuckle Free Kick`, `Low Driven Free Kick`, `Power Free Kick`); DEF gets 3 save tries.
- **Corner Kick**:
  - Pass Part: Captain picks corner taker (`ATK`/`MID`/`DEF`); 4 role-specific pass choices (`Ground/Lob Pass to <teammate>`); opposing players guess **sequentially (`ATK` → `MID` → `DEF`)**:
    - First `ATK` guesses: if intercepted -> that `ATK` faces `DEF` with `Dribble` / `Long Shot`.
    - Else `MID` guesses: if intercepted -> defense-zone MID recovery options.
    - Else `DEF` guesses: if intercepted -> `DEF vs ATK`.
  - Shoot Part (not intercepted): Receiver takes 1 of 7 Header shots (`Power Header`, `Diving Header`, `Glancing Header`, `Looping Header`, `Near Post Flick`, `Backwards Header`, `Header Down The Ground`); DEF gets 3 save tries.
- **Penalty**: Captain picks shooter; 8 options (`Placement`, `Power`, `Panenka`, `Stutter Step`, `Rabona`, `Slow Roll`, `Straight Run Up`, `Curved Run Up`); DEF gets 3 save tries.

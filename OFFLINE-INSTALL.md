# Oven Cure Board — offline install

This program tracks oven cure times for the manufacturing floor. It runs on one laptop. That laptop’s screen is the bench station. An HDMI cable puts the board on the TV. Associates do not use phones, and the program does not use the internet.

## For the associate

### Start

1. Copy the whole `OvenCureBoard` folder onto the laptop. A USB stick is fine. Leave the folder intact.
2. Double-click **Start Oven Cure Board**.
3. Two windows open:
   - **Station** — where you pick an oven, scan or type the MP and lot, and acknowledge a finished part.
   - **TV board** — full screen. Drag that window onto the TV (Windows key + Shift + Left or Right arrow moves a window between screens).
4. On the TV window, click once if it says **Tap to enable sound**, and leave the TV volume up.
5. You can close the black Start window. The board keeps running.

An oven can hold several parts. Each part has its own cure time. When one part is done it turns red. Click **Acknowledge** for that part. The other parts keep cooking.

### Stop

Double-click **Stop Oven Cure Board**. That stops the program. It does not delete cures or history.

### If the PIN box appears

Someone in the shop set a shared PIN. Type it and press Unlock. The TV board itself does not ask for a PIN.

To set or clear the PIN, open the file `.env` in this folder with Notepad (copy `.env.example` to `.env` if you do not have one yet) and set `APP_PIN=`. Leave it blank if this laptop does not need a PIN. Then stop and start the program.

### Back up the cures

The records are the file `data\cure.sqlite` inside this folder. To keep a copy:

1. Double-click **Stop Oven Cure Board**.
2. Copy the whole `data` folder to a USB stick.
3. Double-click **Start Oven Cure Board** again.

To restore, stop the program, replace the `data` folder with the copy, and start again.

History on the station has **Export CSV** if you only need a spreadsheet.

## For the IT security reviewer

### What it is

A local web application served by a bundled Node.js process. The browser on the same laptop is the only client. Pages, fonts, and scripts are files in `app\public`. There is no CDN, no analytics, no update check, and no QR-code service.

### Network

| Item | Behavior |
| --- | --- |
| Listen address | `127.0.0.1` only |
| Port | TCP `8080` |
| Outbound connections | None. The process does not resolve DNS and does not open a socket except the localhost listener. |
| LAN | Off. `LISTEN_LAN` is not set by the Start script. Setting `LISTEN_LAN=1` or `HOST=0.0.0.0` would listen on all interfaces. Do not do that in this facility. |
| Admin rights | Not required. The folder is portable. Nothing is installed as a service. |
| Firewall | No inbound rule is required. Localhost is not reachable from another machine. |

A browser Content-Security-Policy on every response is `default-src 'self'`, so the page cannot load a script, font, or image from another host even if one were added later.

### Process and data

- Windows executable: `runtime\win-x64\node.exe` (official Node.js **22.24.0** x64 from nodejs.org). npm is not included.
- Linux binary, if present: `runtime\linux-x64\node` (same version).
- Application code: `app\server.js` and the files next to it. Storage is `node:sqlite`, which is built into that Node binary. Nothing is compiled on the laptop.
- Database: `data\cure.sqlite` (plus `cure.sqlite-wal` and `cure.sqlite-shm` while it is running). Stop the program before copying them.
- Process id file while running: `data\server.pid`.
- Browser profiles created by the Start script (not cure data): `%LOCALAPPDATA%\OvenCureBoard\`.

### What is stored

Oven names, temperature labels, MP numbers, lot or work-order numbers, initials, and times. No other production data.

### Dependency list and SBOM

There are **no npm packages**. `SBOM.json` is a CycloneDX 1.5 bill of materials.

| Component | Version | License |
| --- | --- | --- |
| Oven Cure Board application | 1.0.0 | Facility-internal. Source is the `app` folder. |
| Node.js official binary | 22.24.0 | MIT for Node itself, plus the third-party notices in `runtime\NODE-LICENSE.txt`. Windows zip SHA-256 `4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366`. Linux tarball SHA-256 `d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2`. |
| DM Sans (files in `app\public\fonts`) | 5.2.8 | SIL Open Font License 1.1. Text is `OFL-DMSans.txt`. |
| DM Mono (files in `app\public\fonts`) | 5.2.7 | SIL Open Font License 1.1. Text is `OFL-DMMono.txt`. |

### How to confirm it stays on localhost

1. Start the program.
2. In PowerShell: `Get-NetTCPConnection -OwningProcess (Get-Content .\data\server.pid) | Select-Object LocalAddress,LocalPort,State`
3. `LocalAddress` should be `127.0.0.1` and `LocalPort` should be `8080`. There should be no remote addresses.

The Start script opens only `http://127.0.0.1:8080/` and `http://127.0.0.1:8080/board`.

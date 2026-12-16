# What Should We Play?

A website that helps a group of 2 to 8 friends pick one multiplayer Steam game to play together. Live at [steamreco.men](https://steamreco.men) (a Steam account is needed there).

Each player signs in with Steam. The host starts a session and shares the invite link. Everyone sets a budget, the host can filter by tags and by how many players must own a game, and the group votes on two games at a time until one is left. A model trained on 137,053 public Steam libraries scores the games for the group.

Team Works on My Machine (WOMM), CS4090 Capstone I, Missouri S&T.

## Repository layout

| Folder | What it holds |
| --- | --- |
| `server/` | Node.js (Express) server: sign-in, sessions, the group vote and the recommender. |
| `Website/` | The  frontend pages. Every server call goes through `Website/js/api.js`. |
| `ML System/` | Notebooks that clean the crawled data and build the model files. |

The [Releases page](https://github.com/yvainerman/steam-recommendation-system/releases/latest) holds the files that are too large for git:

| File | What it is | Needed for |
| --- | --- | --- |
| `model.json`, `games_catalog.csv` | The trained model and its game list (built from our full crawl) | Running the server |
| `output.csv` | The Steam game list the notebooks start from | Rebuilding a smaller model |
| `data.zip` | A smaller sample of our crawl: one CSV per player | Rebuilding a smaller model |

## Requirements

- Node.js 22 or newer, with npm.
- Optional: a [Steam Web API key](https://steamcommunity.com/dev/apikey), only for real Steam sign-in (through our domain).
- Only to rebuild the model: Python 3.11 with Jupyter, pandas, NumPy, SciPy, tqdm and Matplotlib.

## Run it locally (no Steam account needed)

1. Get the code:

   ```bash
   git clone https://github.com/yvainerman/steam-recommendation-system.git
   cd steam-recommendation-system
   ```

2. From the Releases page, download the model files into a new folder `server/model/`. The server does not start without them.

3. Install and start the server:

   ```bash
   cd server
   npm install
   npm start        # or: npm run dev, which restarts on file changes
   ```

   Warnings that `STEAM_API_KEY` and `SESSION_SECRET` are not set are expected when testing.

4. Sign in as a test player: open http://127.0.0.1:8000/auth/dev?steamId=76561190000000001&name=Host

The server only accepts connections from the same computer (127.0.0.1).

## Test a group session without Steam

Test players sign in through `/auth/dev?steamId=<any 17-digit number>&name=<any name>`. Their libraries come from `Website/mock/library.json`: ID `76561190000000001` gets all 15 games.

1. **Host:** sign in with the link in step 4 above. The Games page lists the 15 sample games.
2. **Host:** on Home, click **Start a Group Session**. In the lobby, click **Copy Invite Link**.
3. **Guest:** open a private window (or another browser, so the sign-in cookie is separate) and open http://127.0.0.1:8000/auth/dev?steamId=76561190000000002&name=Guest. Then paste the invite link. Sign in first: without an API key, the invite link's Steam sign-in is off.
4. **Guest:** pick a budget under **Your price range** and click **Ready Up**.
5. **Host:** optionally set **Who has to own it already?**, **Tags to include** and **Tags to exclude**. Pick a budget and click **Start the Group Vote**. At least one other player must be ready.
6. **Both:** in each matchup, click one game within 10 seconds. After the final, both windows show the winning game!
7. **Full results list:** in the lobby's address, change `groups.html` to `results.html` (for example http://127.0.0.1:8000/results.html?session=ABCDE). It ranks up to 20 games that fit, winner first, each with a **View on Steam** link. The Dashboard also lists the session under **Past sessions**.

## Rebuild the model

1. From the Releases page, download the game list and the data sample, and unzip the sample into `data/`:

   The player CSVs must sit directly in `data/`, not in a subfolder. `output.csv` should be outside, in the repo root. `output.csv` is also available as a Git LFS commit, but is replaceable by the version in Releases.

2. Install the Python packages:

   ```bash
   pip install jupyter pandas numpy scipy tqdm matplotlib
   ```

3. From the `ML System` folder, open and run all cells of `generate_main_file.ipynb`, then `eda.ipynb`, then `train_model.ipynb`. They write `processed/model.json` and `processed/games_catalog.csv`.
4. Copy the two files into `server/model/` and restart the server:

   ```bash
   cp processed/model.json processed/games_catalog.csv server/model/
   ```

The sample is smaller than our full crawl (162,238 player files, 137,053 players after cleaning), so its player counts and test scores will be different from the ones in our report. The model files (not data samples) on the Releases page come from the full crawl.

## Real Steam sign-in

Create `server/.env`, restart the server, open http://127.0.0.1:8000 and click **Sign in through Steam**:

```bash
STEAM_API_KEY=your-steam-web-api-key
SESSION_SECRET=a-long-random-string
BASE_URL=http://127.0.0.1:8000
PORT=8000
```

| Setting | What it does |
| --- | --- |
| `STEAM_API_KEY` | Turns on Steam sign-in and real libraries. |
| `SESSION_SECRET` | Signs the sign-in cookie. |
| `BASE_URL` | The address/domain. |
| `PORT` | The port the server listens on (default 8000). |
| `NODE_ENV` | `production` on the live server: turns off test sign-in and sends the cookie only over HTTPS. |

## Database

There is no database server. The first run creates `server/data/db.json`, which holds users, libraries, sessions, past group picks and the Steam cache. Sessions are deleted 24 hours after they are created.

## Hosting steamreco.men

The server runs on a team member's PC with `BASE_URL=https://steamreco.men` and `NODE_ENV=production`. The domain is registered through Cloudflare. The site is up only while that PC and the server are running.

## Known limitations

- Safari does not load the site.
- Everything runs on one PC, with a JSON file as the database, so the site is down when that PC is off.
- A player whose window stops checking in for 3 seconds during a matchup gets a random vote (a development bot is still on in `server/lib/voteEngine.js`).
- The host's "how many must own" rule is applied to the results list but not to the games in the vote (`votePool()` in `server/lib/recommend.js`).
- A player with a private library sees a message, but no link to Steam's privacy settings.
- After the vote, no button leads to the full results list; open `results.html?session=<session ID>` directly.
- The model scores only games with at least 20 players in the crawled data; new releases wait for the next crawl and retrain.
- Not built from the SRS: veto, session lock, account deletion, survey pre-fill and saved ratings.

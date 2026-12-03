Steam style site for steam game recommendation site.

Folders
website/index.html
website/css/styles.css
website/js/main.js
website/assets/
website/README.md
website/.gitignore

Colors
Main dark grey: #171d25ff
Dark grey: #2d323bff
Grey: #67707bff
Light grey: #dcdedfff
Blue: #1a9fffff

Font
Motiva Sans

User flow

Text version of the team's flowchart. Steps marked (auto) happen without the
user doing anything; everything else is a click.

Entry
- A user arrives either by opening the site or by opening an invite link.
- Both entry points land on the same check: are they signed in?
  - Signed in -> skip to "Came from a link?"
  - Not signed in -> Landing page

Sign-in
- Landing page -> Steam sign-in
- Sign-in verified? (auto)
  - No -> back to the landing page
  - Yes -> Load profile + library
- Load profile + library (auto) -> Came from a link?

Came from a link?
- No -> Main page
- Shelves: On sale recommendations, New games for you, Recent group picks
  (only once the user has finished a group vote), Popular multiplayer games
- Yes -> Is the session open and not full?
  - No -> Session unavailable -> Main page
  - Yes -> Add the user to the session -> Guest lobby (groups.html): set a
    price range and ready up, then on to the group vote (survey.html) when
    the host starts it

There is no friends list. The only way into a group is the host's invite link,
which points at groups.html?session=<id>. A signed-out visitor is sent to sign
in with Steam first and then brought straight back to the lobby.

Header and sidebar
- Header: logo, "Steam Recommendation" (both link home), and the profile menu
  (Home, Settings, Log out)
- Left sidebar: the user's games only

Main page
- Start session -> Create the session -> Session lobby (auto), where the host
  copies the invite link and sets the group-wide settings
- Settings (from the profile menu)
  - Refresh library -> Load profile + library
  - Log out / unlink account -> leaves the site

Session lobby
- Answer survey -> Survey -> Submit answers -> Survey answers (auto) -> back to
  the lobby
- Leave session -> Main page
- Host check (auto)
  - Not the host -> wait; when the host closes the lobby, go to Results
  - Host -> Get recommendations

Getting recommendations
- Has everyone answered?
  - Yes -> Run the recommender
  - No -> Rank anyway?
    - Yes -> Run the recommender
    - No -> stay in the lobby
- Run the recommender (auto) -> Any games found?
  - No -> Relax the softest filter -> run the recommender again
  - Yes -> Results

Results
- View on Steam -> the game's Steam store page

Testing the group vote

The vote runs on mock data until the backend exists. js/mock-vote.js plays the
server, and the game is kept in localStorage, so every tab in one browser
shares it. Pages use ES modules, so open the site through a local server
rather than as files, e.g. from the Website folder:

  python -m http.server 8000

Automated tests (plain Node 22, nothing to install), from the repo root:

  node --test Website/tests/vote.test.mjs

They fake the clock, so a full game with 10 second timers runs instantly.

By hand, start a session from the home page, then use the dev panel at the
bottom of the lobby or survey page:
- Add a test player - stands in for someone opening the invite link. Test
  players come from mock/guests.json.
- Bots: on - anyone without a tab open is played by a bot that readies up,
  votes at a random moment, and sometimes sits a matchup out. Good for a
  solo run.
- Bots: off - other players do nothing, so the timer running out and coin
  flips can be checked.
- Open as <player> - opens a new tab that plays as that member. Put the tabs
  side by side to see the votes, reveal and timer stay in step. A member with
  a tab open stops being a bot.
- Reset vote - back to the ready-up screen.

Real multi-device testing (phones on the same wifi, etc.) needs the backend,
since localStorage is per browser.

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
- Yes -> Is the session open and not full?
  - No -> Session unavailable -> Main page
  - Yes -> Add the user to the session -> Session lobby

Main page
- Start session -> Create the session and its invite link -> Session lobby (auto)
- Settings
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

we have 39k+ steam libraries in data (at least that i'm using atm).
site should help friends decide what to play together with two lists:
* games everyone owns.
* games some/all don't own yet.

### DATA FILES
`processed/games_catalog.csv`: for backend, budget check and finding owned games
`processed/model.json`: model file. for scoring games per person

### CODE FILES
`generate_main_file.ipynb`: works out average & median playtime for all games.
`eda.ipynb`: cleans the game list & player data, turns playtime into score, then splits data for testing.
`train_model.ipynb`: trains model, picks best k, tests it. outputs model.json
`recommender.py`: uses model.json to suggest games for 1 player (sample file for site backend).

# SESSION RUN
1. people join, collect steam ID on backend and we request their game list (on every join, so it updates). if details are private, return nothing, so treat it as an empty library and model will fall back on most popular games instead.
2. everyone sets budget slider 
3. build candidate lists
   * play now: games everyone owns that are recommendable (multiplayer, not adult) in `games_catalog.csv`
   * should get: for each person, score every game with `model.json` and take their top 20 games they don't own. keep only games that pass the budget rule for everyone who would have to buy said game.
4. give every candidate a group score
   * for each person, turn their model scores into a rank from 0 to 1, where 1 is best match
   * add the ranks up. with 3 people, score would go from 0 to 3, etc...
   * a game that isn't in our `model.json` file gets 0.
   * ranking step stops the person that has the most hours dominanting the decision
5. pick 10 games, for example. 5 for play now, 5 for should buy, with best group score first on list. could also make list shorter...
6. veto step. each person can remove 1 game each, then we can either refill back to 10 (so take games that didn't make the cut initially) or keep it.
7. tinder bracket time (compare games from both lists until we land on 1 contender or 2)
# Chess Move Analyzer

A small Firefox extension I use to test my own chess site. It watches the board, runs Stockfish locally in the background, and shows chess.com-style move labels next to the game.

What it does:

- Rates the last move for both sides: Brilliant, Great, Best, Excellent, Good, Inaccuracy, Mistake, Blunder (badge on the board plus a side panel)
- Keeps a count of each label for White and Black
- Lists the top engine lines for the side to move, with win chance in percent
- Shows the evaluation and optionally draws arrows for the suggested moves

Everything runs in the browser. No server, no network requests.

## Install

1. Download a browser build of Stockfish from [nmrugg/stockfish.js](https://github.com/nmrugg/stockfish.js/releases). The `lite-single` build works well (a `.js` file plus a `.wasm` file with the same name). The asm.js build is a single file and works everywhere, but it's noticeably weaker.
2. Drop the engine files into this folder, next to `background.js`.
3. Open `background.js` and set `ENGINE_FILE` on the first line to the name of the `.js` file. The `.wasm` file has to sit next to it with the same base name.
4. In Firefox, go to `about:debugging#/runtime/this-firefox`, click "Load Temporary Add-on" and pick `manifest.json`.
5. Open your chess site, click the extension icon, hit "Add current site" and save.

The host list can be edited at any time from the popup, no need to reload the extension. On sites that aren't in the list it does nothing.

Temporary add-ons are removed when Firefox restarts. If you want it permanent, sign it through [addons.mozilla.org](https://addons.mozilla.org/developers/) as an unlisted add-on, or use Firefox Developer Edition / Nightly with `xpinstall.signatures.required` set to `false`.

## Settings

| Option | Meaning |
| --- | --- |
| Hosts | Domains or IPs the extension is active on. Ports are fine (`192.168.1.5:3000`), and `*.example.com` matches subdomains. |
| Depth | Stockfish search depth. 12 is fast, higher is stronger but slower. |
| Lines shown | How many candidate moves to display (1-5). |
| Board selector | CSS selector for the board element. |
| Highlight selector | CSS selector for the last-move highlight squares. |

## Board markup

The extension reads the board straight from the DOM, and it expects chess.com-style markup:

- a board element, `wc-chess-board` by default (change it in the popup)
- pieces as `.piece` elements with a color+type class (`wp`, `bk`, ...) and a `square-XY` class, where X is the file (1-8) and Y is the rank (1-8)
- last-move highlights as `.highlight.square-XY`
- a `flipped` class on the board when it's shown from Black's side

If your site uses something different, the place to change is `readPieces()` and `stmFromHighlights()` in `content.js`.

## Known limitations

- Castling rights are guessed from where the king and rooks stand, so if they moved away and came back the FEN can be wrong. En passant isn't tracked.
- There's no opening book, so book moves aren't marked as such.
- "Brilliant" is a heuristic (a piece sacrifice that doesn't hurt the evaluation). It won't always match what chess.com gives.
- Move text is plain SAN without check signs or disambiguation.

## Fair play

This is meant for developing and testing your own site. Don't use engine assistance in real games on other platforms, that's cheating.

## Credits

Chess engine: [Stockfish](https://stockfishchess.org/) via [stockfish.js](https://github.com/nmrugg/stockfish.js). Stockfish is GPLv3, so check its license terms if you plan to bundle it in your repo.

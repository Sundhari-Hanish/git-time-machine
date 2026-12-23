# git time machine

Watch any git repository grow like a living culture. Every file is a cell: it buds off when it is created, swells as it gains lines, glows when someone edits it, and bursts when it is deleted. Folders are the membranes that hold them together.

![The history of Express, replayed](media/demo.gif)

*The full history of [Express](https://github.com/expressjs/express), from 2009 to 2026.*



**[Watch the live demo](https://sundhari-hanish.github.io/git-time-machine/)**



## Try it

You need [Node.js](https://nodejs.org) 18 or newer, and git. There is nothing else to install.

```sh
npx github:Sundhari-Hanish/git-time-machine path/to/repo
npx github:Sundhari-Hanish/git-time-machine https://github.com/pallets/flask
```

This writes one HTML file and opens it. The file works offline and has everything inside it, so you can send it to someone or host it anywhere.

The page contains file names, commit messages and author names. Keep that in mind before sharing one made from a private repository.

## In the page

- **Drag the timeline** to travel through history. It shows lines of code by language.
- **Scroll** to zoom, **drag** to move, **double-click** to reset.
- **Click a cell** to see that file's whole life.
- **Click a language** to highlight it.
- **Space** plays and pauses, **left and right arrows** step one commit.
- **Light** switches from fluorescence to brightfield, like the two modes of a microscope.
- **Save video** records the replay in 1080p.

## Options

| Option | What it does |
| --- | --- |
| `-o, --out FILE` | Where to write the page |
| `--all-files` | Keep lockfiles, vendored and minified files |
| `--max-files N` | Keep only the N largest files (default 5000) |
| `--no-open` | Do not open the page when it is ready |

## How it works

1. `src/history.js` streams `git log --raw --numstat` and folds it into a list of line counts per commit. Renames keep their identity, so a moved file travels to its new folder instead of dying and being reborn.
2. `src/render.js` compresses that list and packs it into a single page.
3. `src/page/app.js` replays it on a canvas. Each folder runs its own small physics simulation in its own coordinates, so cells only ever push against their neighbours.

It follows the main branch, so work from a merged branch arrives in one step, at the merge, under the name of whoever merged it. Playback time is half commits and half calendar, which gives busy weeks room and keeps quiet years short.

## Development

```sh
node src/cli.js path/to/repo
npm test
```

## License

[MIT](LICENSE). The bundled typeface, Familjen Grotesk, is under the [SIL Open Font License](src/page/font-LICENSE.txt).

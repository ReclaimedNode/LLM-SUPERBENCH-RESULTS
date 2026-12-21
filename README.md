# LLM-Super-Bench results

Results of the [LLM-Super-Bench](https://github.com/ReclaimedNode/LLM-Super-Bench) standard test set, from anyone who
runs it. The steps of that test set are fixed and only ever added to, so a run on your machine can be set beside a run
on anyone else's.

**[Open the leaderboard](https://bench.reclaimednode.com/)** to rank, filter and compare runs by any figure, or [read the table](RESULTS.md).

## Send your results

You need LLM-Super-Bench, a finished methodology run, and a GitHub account.

1. Run the standard test set on one machine: **RUN** under **TESTS** on the page, or
   `bun run methodology run --machine "<its name>"`. [METHODOLOGY.md](https://github.com/ReclaimedNode/LLM-Super-Bench/blob/main/METHODOLOGY.md)
   says how to get numbers that repeat.
2. Make the file. Under **TESTS**, in **SHARE THESE RESULTS**, type what the machine is (for example
   `Mac Studio M3 Ultra, 512 GB`) and press **PREPARE THE FILE**. Or: `bun run submit --hardware "Mac Studio M3 Ultra, 512 GB"`.
   The tool writes `submission-<time>.json` and shows what is in it.
3. Press **OPEN THE FORM ON GITHUB** (or [open it here](../../issues/new?template=submit.yml)), drag the file into the
   box marked **Results file**, and submit.

A script answers on your issue within a minute or two, saying whether the file can be accepted and, if not, why. A
maintainer then looks at it. When it is accepted, your run is added to the [results table](RESULTS.md) and the issue is
closed.

### What is in the file, and what is not

The file holds the numbers each finished step measured, the model's name, what the model server reported about itself
(engine, build, quantisation, slots, context), your launch notes, the tool's version, and the hardware name you typed.

Before it is written, the tool:

- replaces the machine's own name with the hardware name you typed, everywhere;
- masks network addresses, local host names, home folders, logins and API keys, and every web address in the launch
  notes;
- leaves out the text of the model's answers in quality runs, keeping only whether each was right.

It shows you the launch notes as they will be published. The file is plain text: read it before you send it. This
repository checks every file for the same things again and refuses one that still holds any of them.

### What is checked, and what is not

Every file is checked for form: that the tool wrote it, that each finished step has its result, and that nothing
private is in it. **The numbers are not measured again.** A row is what its submitter reported. Runs made by Reclaimed
Node are marked with a ✓.

The reviewer is told when a run was made with a changed copy of the tool, when the server was busy with other work as
a step started, and when the launch notes are missing.

### How model names are listed

Names that differ only in capitals, spaces, dashes or underscores are listed as one model, under the spelling published
first. Dots and every word count, so versions and variants stay apart. A run's own file is never changed, and `index.json`
and the run's page give the name it was submitted with where that differs. The same name does not mean the same weights:
the quantization and the launch notes say what was run.

## Use the results

- The [leaderboard](https://bench.reclaimednode.com/) ranks every run by any figure, filters by hardware, model and server, compares runs side by side, and has a page for each run. Its address carries the query, so a view can be linked. It is the `docs/` folder here, served by GitHub Pages at bench.reclaimednode.com (`docs/CNAME`), and reads `docs/data.json`, which is rewritten whenever a run is published.
- [RESULTS.md](RESULTS.md) is the table, for reading.
- [index.json](index.json) is the same table for programs.
- Each run's file is under `submissions/<hardware>/<model>/`. Download one and open it with **ADD ANOTHER RUN FILE** on
  the tool's results page to see its charts beside your own.

## Licence

The results under `submissions/`, and the tables made from them, are published under
[Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/). Credit "LLM-Super-Bench community
results" with a link to this repository. The scripts under `.github/` are MIT, as LLM-Super-Bench is. See
[LICENSE.md](LICENSE.md).

## For maintainers

- A new submission gets the label `ready for review` or `needs a new file`, with a comment that says why.
- To publish one, add the label **`accepted`**. The file is checked again, written to `submissions/`, the tables are
  rebuilt, and the issue is closed with the label `published`. Only someone who can write to this repository can do
  this.
- To take a run down, delete its file and run `node .github/scripts/intake.mjs index`, then commit.
- `.github/scripts/submission-check.mjs` is the same file as `public/submission-check.js` in LLM-Super-Bench. Change
  one, copy it to the other: the tool uses it to say beforehand whether a file would be accepted.
- The figures the leaderboard ranks are worked out from each file by `.github/scripts/metrics.mjs`. `.github/scripts/step-names.json` is the step names from the tool's `methodology/steps.json`: add to it when the tool gains a step.
- Tests: `node --test test/intake.test.mjs test/site.test.mjs`.

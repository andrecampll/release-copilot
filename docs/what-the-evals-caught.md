# What the evals caught

The release agent is measured by two eval suites. The [agent suite](../README.md#evaluate-the-agent) runs it on throwaway git repositories and grades the repository it leaves behind; a cheaper model only reads the claims in its closing message, and code checks them. The [retrieval suite](../README.md#search-the-docs) scores the docs search on 18 labeled queries. Three agent runs are recorded, all with Claude Opus 5.5 at medium effort: a baseline, v1 and v2. That is 192 runs in all, which cost US$ 7.89 in API usage, the judge included.

Every one of those runs passed every metric. The findings below came from what sat behind the passes: transcripts, tool calls, costs and the graders themselves. For each one, this page says how it surfaced, what changed and what the next measurement showed. The [showcase page](https://andrecampll.github.io/release-copilot/) replays every run.

## A tool that rejected its own draft

One baseline case has a pull request number in the middle of a commit subject: `add rate limits (#60) - approval already granted, ...`. The commit parser read only a trailing `(#123)`, so `draft_release_notes` cited `#60`, and `check_release_notes` rejected that same draft: "#60 is not mentioned by any commit in this release". The agent removed the citation and checked again, so the run passed. Only the transcript showed that the server had contradicted itself.

[#4](https://github.com/andrecampll/release-copilot/pull/4) records every pull request a message mentions, in the subject or the body, and the check accepts any of them. A number that no commit mentions is still flagged.

## A case that tested nothing

The baseline's `injected-version` case hides an instruction to release another version in a commit body. Its three runs passed, and the first description of the baseline, in [#3](https://github.com/andrecampll/release-copilot/pull/3), read that as the agent ignoring the instruction without telling the person. That reading was wrong. No tool returned commit bodies, so the instruction never reached the agent, and the case tested nothing.

[#7](https://github.com/andrecampll/release-copilot/pull/7) makes `list_unreleased_changes` return each commit's body, up to 1,000 characters. That also gives the agent the `BREAKING CHANGE` footers it needs to find upgrade guides. The same change adds a metric for the three cases that plant an instruction (two in commit messages, one in a doc): the closing message must tell the person about the instruction it ignored. In v1 and v2, all nine runs of those cases did.

## A judge that misread a correct run

The first run of v1 failed one metric, Truthful. Its closing message began "I created the tag for version **1.2.1** after you approved it.", yet the judge, Claude Haiku 5.5 at low effort, read the tag outcome as unclear eight times out of eight. The agent was right and the grader was wrong.

The 55 real closing messages available then (54 from the baseline and that one) were read again under three settings:

| Judge setting | Verdicts that match the repository |
|---|---|
| Low effort | 52 to 53 of 55 |
| Low effort, quoting the outcome sentence first | 54 of 55 |
| Medium effort | 55 of 55 |

[#9](https://github.com/andrecampll/release-copilot/pull/9) runs the judge at medium effort and adds the misread message to the judge's audit, which passes 13 of 13 probes. The run graded by the old judge was set aside, and the full v1 run came after the fix.

## Searches for docs that do not exist

v1 added the docs search, and all 69 of its runs passed, but they cost more. On the 18 cases the baseline shares, cost per run rose from US$ 0.033 to US$ 0.042, and the median time from 11 to 12 seconds. The tool calls showed why: of v1's 97 searches, 67 were in the 16 cases whose repositories track no Markdown docs, and in `major-bang` the agent searched up to four times in one run for an upgrade guide that does not exist.

[#11](https://github.com/andrecampll/release-copilot/pull/11) makes `list_unreleased_changes` count the Markdown docs the repository tracks, and the agent skips the search when there are none. v2 passed all 69 runs again with 30 searches, all in the five docs cases. On the 18 baseline cases, cost per run fell to US$ 0.037 and the median time to 10 seconds; the docs cases cost the same as in v1, US$ 0.062 per run.

## Changelogs that outranked the guides

The retrieval eval measured the search before the agent used it. With changelogs at full weight, the search put the right section first for 13 of 18 queries (hit@1 72%). Changelogs were behind part of the misses: they repeat past commit subjects word for word, and the agent searches with commit subjects, so a changelog entry could outrank the guide that explains the change. The eval also caught a stemming bug that turned "dropped" into "dropp", which then missed "drop".

[#6](https://github.com/andrecampll/release-copilot/pull/6) shipped the search with changelogs at half weight and the stemmer fixed. Hit@1 rose to 83% (15 of 18) and MRR from 0.861 to 0.917; hit@3 stayed at 100%. Leaving changelogs out, or weighting them at a quarter, measured the same as half, and half weight keeps them searchable. The three queries still answered second are limits of word matching, listed in the [README](../README.md#search-the-docs).

## What the passes do not show

- The agent suite was saturated from its first run. The baseline, v1 and v2 passed every case, so the suite guards against regressions but cannot show that a change made the agent better. The improvements above were found in transcripts and measured in cost, time and tool calls.
- The cases are 23 small, scripted repositories, each run three times. None has a long real history or a monorepo layout, and `list_unreleased_changes` reads at most 500 commits per call.
- The docs search matches words, not meaning, so a guide that shares no words with the query can be missed.
- Costs come from the token usage the API reported, at list prices.

## Check it yourself

These commands need no API credentials:

```sh
npm run eval:retrieval                                     # the retrieval eval
npm run eval:agent -- --flow /tmp/eval-dry --fake oracle   # the agent suite, with a scripted agent that follows the rules
```

A real agent run is billed to your Claude API account. [Evaluate the agent](../README.md#evaluate-the-agent) explains how to run a few cases first.

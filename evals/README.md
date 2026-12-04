# Offline Scout evaluation

Run `npm run eval:offline` for JSON with results by query. Use `npm run eval:offline -- --summary` for aggregate scores and failed cases. To save a machine-readable report, use `node evals/run-scout.js > scout-eval.json`. The evaluator exits with status 1 if any golden case fails.

The 25 manually labeled queries in [scout-golden.json](scout-golden.json) use the fictional athlete and competition records in [src/athletes.js](../src/athletes.js). The runner calls the same scout search entry point as Discover with an empty provider configuration. It uses rules-based query interpretation, ranking and templated highlights, without network calls or the local submissions database.

Each `expected` row contains the athlete ID, numeric qualifying mark in seconds or metres, and exact evidence record ID, in rank order. An empty list means no match unless the case specifies a `clarification` fragment. `unverified` lists evidence IDs expected to lack independent meet verification. Optional `reason`, `highlight`, and `highlightRecords` check query-specific facts.

| Metric | Scoring | Release gate |
| --- | --- | --- |
| Response relevancy | Precision@5 counts distinct relevant athletes among the first five returned. Recall@5 divides that count by all labeled relevant athletes. Query scores are averaged across applicable cases. | Every applicable case must achieve full precision and the maximum recall possible at five. |
| Accuracy | Exact match of the full ranked list, athlete IDs, qualifying marks, evidence IDs and verification labels. Empty searches and clarifications must return the correct outcome. | Every case must pass. |
| Response helpfulness | Each recommendation must explain the mark, event, age, category and geography, and include a cited highlight. Where labeled, it must include the expected cutoff, insight or clarification. | Every case must pass. |
| Groundedness and unsupported citations | Each primary and highlight citation must resolve to an existing result for that athlete. The evaluator checks the source, date, mark, location and verification details against the record. The primary citation must substantiate the returned mark. | Every citation must resolve and agree with the record. |

Cases with no expected or returned athletes have no retrieval score. A false-positive result in those cases still fails precision and accuracy. Cases without citations have no citation score. The report averages accuracy and helpfulness over all cases and computes groundedness across all citations.

Citation checks detect fabricated or inconsistent references. They do not score every prose claim, live Sarvam/DeepSeek interpretation, semantic retrieval quality, or Document AI extraction quality. The server test suite mocks provider behavior. The browser suite checks that actual links resolve and exercises local OCR on a synthetic Masked Aadhaar fixture. Live document extraction needs its own labeled synthetic corpus and separate run.

When changing behavior deliberately, label expected results from the source records and the product requirement. Review changed expectations before updating the benchmark.

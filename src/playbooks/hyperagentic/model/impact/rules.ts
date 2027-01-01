/** What makes an impact page a part of a chain, in the words that agents get. */
export const IMPACT_RULE =
  'An impact page is in the phase Impact and says what should get better. It has the slugs of its problems in `dependsOn`. Each thing that somebody can find out about it is a record in `measures`, with `page` as the slug of the impact page, a `name`, and a `goal`: a number such as `{"kind": "number", "compare": "at-most", "value": 10, "unit": "KB"}`, or `{"kind": "text", "text": "…"}`. Write the goal before the work starts. Never make one up afterwards so that it fits the result.';

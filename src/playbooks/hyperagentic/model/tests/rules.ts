/** What agents are told about tests, in the same words everywhere. */
export const TEST_LAYER_RULE =
  "A good test is fast, depends on nothing else, and says exactly what broke. Each higher layer of the test pyramid gives up some of that. So put a test into the lowest layer that can show the problem, and for each one above `unit`, write down why no lower layer can. There is no right number of tests for a layer. What tests play, such as a service, needs one test that compares it with the real one.";

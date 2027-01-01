# See whether your tests are healthy

The view **Tests** of the embedded Playbook shows all tests of your project as a test pyramid. You see what each layer costs, which tests could be in a lower layer, and what nothing tests.

There is no right number of tests. A good test is fast, depends on nothing else, and says exactly what broke. Each higher layer gives up some of that. So each test above the lowest layer needs a good reason to be there.

## Fill the view

Ask your agent, for example in a comment or in its own console:

> Run all tests, and import them with `atelier hyperagentic import-tests`. Then read each test file, and describe it with `describe-tests`.

The agent needs no special test program. It converts the report of yours, such as JUnit, and the one for coverage if you have it. `atelier hyperagentic import-tests --help` prints the form.

If you have many test files, ask for one part of the code at a time. A file that nobody described yet is listed under **No layer yet**.

## Read the view

1. Open **Tests** in the phase Model. Each row is a height of the pyramid, and the width of a bar is the number of tests in that layer. So the drawing has the shape that your tests really have. It does not have to be a pyramid: what counts is that each test above the lowest row has a good reason. A layer can also have no tests.
2. Look at **What to look at**. Each line leads to a list:

   | Line                                    | What it means                                                                       |
   | --------------------------------------- | ----------------------------------------------------------------------------------- |
   | Fails                                   | The test failed in the last run                                                     |
   | Nothing tests it                        | Somebody found something that can break without a test noticing                     |
   | Played, and compared with nothing       | Tests play a service or a program, and no test checks that the real one is the same |
   | No layer yet                            | Nobody described the file yet                                                       |
   | No reason to be this high               | Nobody wrote down why no lower layer can show the same                              |
   | Could be lower                          | Whoever read the test found a cheaper way to show the same                          |
   | A unit test that uses something outside | It depends on the disk, the network, time, or something else outside its program    |

3. Click a layer or a part of the code to see its test files, and a file to see why it is in its layer.

   **Where half of the time goes** names the files of the layer where a cheaper test saves most. Often, a test starts the whole system and only checks one decision. Test that decision where it is made, and keep one test that shows that the parts work together.

4. Click a test to see its code. Atelier reads it from your project at that moment.

In **What each layer costs**, **Only here** is the number of lines that no test of a lower layer, or of the one beside it, runs. That is what the height of the layer gives you. If it is almost nothing, ask whether you need those tests.

Coverage shows which code runs in tests. It does not show that a test would notice a mistake there.

## Keep it current

Ask for a new import after larger changes. The descriptions stay, so the agent only has to read new files.

A website that you [export](../reference/cli.md) has the names of the tests, but not their code.

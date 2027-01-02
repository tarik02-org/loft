# The pictures of the README

`docs/images` is made by a command, so that the pictures show Loft as it is now. Start the workflow [pictures](../../.github/workflows/pictures.yml) by hand, look at its artifact, and put `docs/images` of it into a pull request:

```sh
gh workflow run pictures.yml --ref <branch>
gh run download <run> --name pictures --dir .
```

All that is in a window is the real app, on made-up data. Only the devices around are drawn:

| Where                | What                                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `src/stage/Story.ts` | The spaceport: its folders, projects and threads, and what the model answers                                       |
| `src/stage/`         | Starts a real Loft with that, a model that says what the story has, and a clock that moves only when it is told to |
| `src/stage/made/`    | The page that an agent of the story makes                                                                          |
| `src/shots.ts`       | Which windows are taken, how large, and what a person has opened there                                             |
| `src/frames/`        | The devices, and how they lie in each picture                                                                      |

Two runs of the same commit give the same files. A window is taken only once it has been the same for a second, and the browser, with its fonts, is that of the image in the workflow. `playwright-core` has to have the version of that image.

Everybody and everything in the story is made up. Keep it so: no names of people, companies, hosts or models that there are.

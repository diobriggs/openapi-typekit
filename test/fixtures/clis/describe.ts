// Prints how it was started, so tests can check what the harness passes to a CLI.
process.stdout.write(
  `${JSON.stringify({
    args: process.argv.slice(2),
    cwd: process.cwd(),
    noColor: process.env.NO_COLOR,
    forceColor: process.env.FORCE_COLOR,
  })}\n`,
);

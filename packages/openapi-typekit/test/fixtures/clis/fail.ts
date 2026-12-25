// Fails at once, without reading standard input.
process.stderr.write("boom\n");
process.exitCode = 3;

import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Testing Library unmounts what a test rendered only when Vitest's globals are on; they're off here.
afterEach(() => {
  cleanup();
});

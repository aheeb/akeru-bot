import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../state/session", () => ({ environmentSession: {} }));

import { httpDispatchOutcome } from "./environmentHttp";

describe("httpDispatchOutcome", () => {
  it("separates a refused command from one that never got an answer", () => {
    expect(httpDispatchOutcome(200)).toBe("accepted");
    expect(httpDispatchOutcome(204)).toBe("accepted");
    // The server refused it: a retry would be refused too.
    for (const status of [400, 401, 403, 404, 409, 422]) {
      expect(httpDispatchOutcome(status)).toBe("rejected");
    }
    // About the moment, not the command: worth sending again later.
    for (const status of [null, 408, 429, 500, 502, 503]) {
      expect(httpDispatchOutcome(status)).toBe("unreachable");
    }
  });
});

import { describe, expect, it } from "vitest";
import { fingerForKey, keyCapLabel } from "./fingerGuide";

describe("fingerGuide", () => {
  it("maps home-position keys to the finger that types them", () => {
    expect(fingerForKey("a")).toBe("左手の小指");
    expect(fingerForKey("K")).toBe("右手の中指");
    expect(fingerForKey("g")).toBe("左手の人さし指");
    expect(fingerForKey("n")).toBe("右手の人さし指");
    expect(fingerForKey("-")).toBe("右手の小指");
  });

  it("returns null for keys without a guide", () => {
    expect(fingerForKey(" ")).toBeNull();
    expect(fingerForKey("")).toBeNull();
  });

  it("shows letters as capitals on the keycap", () => {
    expect(keyCapLabel("a")).toBe("A");
    expect(keyCapLabel("-")).toBe("-");
  });
});

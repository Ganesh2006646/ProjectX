import { describe, expect, it } from "vitest";
import { formTeams } from "./teams";

describe("team formation", () => {
  it("forms complete teams and a final smaller team without losing members", () => {
    const teams = formTeams([1, 2, 3, 4, 5], 2, () => 0);
    expect(teams.map((team) => team.length)).toEqual([2, 2, 1]);
    expect(teams.flat().sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("rejects a non-positive team size", () => {
    expect(() => formTeams([1], 0)).toThrow(/positive integer/);
  });
});

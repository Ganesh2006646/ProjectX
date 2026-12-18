export function formTeams<T>(
  members: T[],
  teamSize: number,
  random: () => number = Math.random,
): T[][] {
  if (!Number.isInteger(teamSize) || teamSize < 1) {
    throw new Error("teamSize must be a positive integer");
  }

  const shuffled = [...members];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const swapIndex = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [
      shuffled[swapIndex],
      shuffled[index],
    ];
  }

  const teams: T[][] = [];
  for (let index = 0; index < shuffled.length; index += teamSize) {
    teams.push(shuffled.slice(index, index + teamSize));
  }
  return teams;
}

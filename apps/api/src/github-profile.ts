export function resolveGitHubAvatarUrl(
  githubId: string,
  avatarUrl: string | null,
): string | null {
  if (avatarUrl) {
    return avatarUrl;
  }
  return /^\d+$/.test(githubId)
    ? `https://avatars.githubusercontent.com/u/${githubId}?v=4`
    : null;
}

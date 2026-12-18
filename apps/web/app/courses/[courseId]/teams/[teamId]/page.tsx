import { TeamWorkspace } from "../../../../../components/team-workspace";

export default async function PrivateTeamPage({
  params,
}: {
  params: Promise<{ courseId: string; teamId: string }>;
}) {
  const { courseId, teamId } = await params;
  return <TeamWorkspace courseId={courseId} teamId={teamId} />;
}

import { PublicShowcaseDetail } from "../../../components/public-showcase";

export default async function ShowcaseTeamPage({
  params,
}: {
  params: Promise<{ teamId: string }>;
}) {
  const { teamId } = await params;
  return <PublicShowcaseDetail teamId={teamId} />;
}

import { EvaluationConsole } from "../../../../components/evaluation-console";

export default async function CourseEvaluationPage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const { courseId } = await params;
  return <EvaluationConsole courseId={courseId} />;
}

import { GlobalCourseView } from "../../../../components/global-course-view";

export default async function GlobalCoursePage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const { courseId } = await params;

  return <GlobalCourseView courseId={courseId} />;
}

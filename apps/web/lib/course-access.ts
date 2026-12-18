export type UserRole = "ADMIN" | "FACULTY" | "INSTRUCTOR" | "STUDENT";

export type CourseRoleAccess = {
  currentUserRole: UserRole;
  courseRole: UserRole;
  canManageTeams: boolean;
  canCreateTeams: boolean;
  canEvaluate: boolean;
  canViewSimilarity: boolean;
};

export type CourseAccessState =
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "ready"; access: CourseRoleAccess };

const EVALUATOR_ROLES = new Set<string>(["ADMIN", "FACULTY", "INSTRUCTOR"]);

export function isEvaluatorRole(
  role: unknown,
): role is "ADMIN" | "FACULTY" | "INSTRUCTOR" {
  return typeof role === "string" && EVALUATOR_ROLES.has(role);
}

function asUserRole(role: unknown): UserRole {
  return isEvaluatorRole(role) ? role : "STUDENT";
}

export function normalizeCourseRoleAccess(raw: unknown): CourseRoleAccess {
  const record =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const currentUserRole = asUserRole(record.currentUserRole);
  const courseRole = asUserRole(record.courseRole ?? currentUserRole);
  const roleAllowsEvaluation =
    isEvaluatorRole(currentUserRole) && isEvaluatorRole(courseRole);
  const canEvaluate = roleAllowsEvaluation && record.canEvaluate === true;
  const canViewSimilarity =
    roleAllowsEvaluation &&
    (typeof record.canViewSimilarity === "boolean"
      ? record.canViewSimilarity
      : canEvaluate);

  return {
    currentUserRole,
    courseRole: canEvaluate ? courseRole : "STUDENT",
    canManageTeams: record.canManageTeams === true,
    canCreateTeams: record.canCreateTeams === true,
    canEvaluate,
    canViewSimilarity,
  };
}

export function canShowEvaluationLink(state: CourseAccessState): boolean {
  return state.status === "ready" && state.access.canEvaluate;
}

export function canShowSimilarityPanel(state: CourseAccessState): boolean {
  return state.status === "ready" && state.access.canViewSimilarity;
}

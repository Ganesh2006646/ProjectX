import fs from "node:fs";
import path from "node:path";
import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";

type RelationExpectation = {
  model: string;
  field: string;
  onDelete: "Cascade" | "Restrict" | "SetNull";
};

function getRelationOnDelete(
  modelName: string,
  fieldName: string,
): string | undefined {
  const model = Prisma.dmmf.datamodel.models.find(
    (item) => item.name === modelName,
  );
  const field = model?.fields.find((item) => item.name === fieldName);
  return field?.relationOnDelete;
}

describe("BUG-11 Prisma referential integrity and deletion lifecycle", () => {
  it("preserves immutable ContributionEvent records and course ownership via Restrict", () => {
    const expectations: RelationExpectation[] = [
      { model: "Course", field: "owner", onDelete: "Restrict" },
      { model: "ContributionEvent", field: "team", onDelete: "Restrict" },
      { model: "ContributionEvent", field: "user", onDelete: "Restrict" },
    ];

    for (const item of expectations) {
      expect(getRelationOnDelete(item.model, item.field)).toBe(item.onDelete);
    }
  });

  it("preserves historical RubricEvaluation and Submission records while allowing safe SetNull on optional student/reviewer links", () => {
    const expectations: RelationExpectation[] = [
      { model: "RubricEvaluation", field: "course", onDelete: "Restrict" },
      { model: "RubricEvaluation", field: "team", onDelete: "Restrict" },
      { model: "RubricEvaluation", field: "evaluator", onDelete: "Restrict" },
      { model: "RubricEvaluation", field: "student", onDelete: "SetNull" },
      { model: "Submission", field: "assignment", onDelete: "Restrict" },
      { model: "Submission", field: "submittedBy", onDelete: "Restrict" },
      { model: "Submission", field: "reviewer", onDelete: "SetNull" },
      { model: "SubmissionFile", field: "submission", onDelete: "Cascade" },
    ];

    for (const item of expectations) {
      expect(getRelationOnDelete(item.model, item.field)).toBe(item.onDelete);
    }
  });

  it("cascades workspace and unsubmitted assignment records consistently on Course, Team, Project, and User deletion", () => {
    const expectations: RelationExpectation[] = [
      { model: "Team", field: "course", onDelete: "Cascade" },
      { model: "BoardColumn", field: "team", onDelete: "Cascade" },
      { model: "Task", field: "column", onDelete: "Cascade" },
      { model: "Task", field: "team", onDelete: "Cascade" },
      { model: "Task", field: "assignee", onDelete: "SetNull" },
      { model: "Project", field: "course", onDelete: "Cascade" },
      { model: "Project", field: "creator", onDelete: "Restrict" },
      { model: "ProjectAssignment", field: "project", onDelete: "Cascade" },
      { model: "ProjectAssignment", field: "team", onDelete: "Cascade" },
      { model: "ProjectAssignment", field: "student", onDelete: "Cascade" },
    ];

    for (const item of expectations) {
      expect(getRelationOnDelete(item.model, item.field)).toBe(item.onDelete);
    }
  });

  it("prepares a forward migration compatible with prior constraint names and the ContributionEvent immutability trigger", () => {
    const migrationsDir = path.resolve(process.cwd(), "prisma", "migrations");
    const initSql = fs.readFileSync(
      path.join(migrationsDir, "20261121100000_init", "migration.sql"),
      "utf8",
    );
    const sprint2Sql = fs.readFileSync(
      path.join(
        migrationsDir,
        "20261124170000_sprint2_infrastructure",
        "migration.sql",
      ),
      "utf8",
    );
    const sprint4Sql = fs.readFileSync(
      path.join(
        migrationsDir,
        "20261201120000_sprint4_evaluation_console",
        "migration.sql",
      ),
      "utf8",
    );
    const submissionSql = fs.readFileSync(
      path.join(
        migrationsDir,
        "20261211223800_project_submission_workflow",
        "migration.sql",
      ),
      "utf8",
    );
    const reconcileSql = fs.readFileSync(
      path.join(
        migrationsDir,
        "20261212133000_reconcile_deletion_integrity",
        "migration.sql",
      ),
      "utf8",
    );

    expect(initSql).toContain('CONSTRAINT "Course_ownerId_fkey"');
    expect(initSql).toContain("ON DELETE RESTRICT");
    expect(sprint2Sql).toContain(
      'CREATE TRIGGER "ContributionEvent_immutable"',
    );
    expect(sprint4Sql).toContain(
      'ADD CONSTRAINT "RubricEvaluation_courseId_fkey"',
    );
    expect(sprint4Sql).toContain(
      'ADD CONSTRAINT "RubricEvaluation_teamId_fkey"',
    );
    expect(submissionSql).toContain(
      'ADD CONSTRAINT "ProjectAssignment_teamId_fkey"',
    );
    expect(submissionSql).toContain(
      'ADD CONSTRAINT "ProjectAssignment_studentId_fkey"',
    );
    expect(submissionSql).toContain(
      'CONSTRAINT "ProjectAssignment_exactly_one_target_check"',
    );

    expect(reconcileSql).toContain(
      'DROP CONSTRAINT "ProjectAssignment_teamId_fkey"',
    );
    expect(reconcileSql).toContain(
      'DROP CONSTRAINT "ProjectAssignment_studentId_fkey"',
    );
    expect(reconcileSql).toContain(
      'DROP CONSTRAINT "RubricEvaluation_courseId_fkey"',
    );
    expect(reconcileSql).toContain(
      'DROP CONSTRAINT "RubricEvaluation_teamId_fkey"',
    );
    expect(reconcileSql).not.toMatch(/SET NULL/i);
    expect(reconcileSql).not.toMatch(/ContributionEvent/i);
  });

  it("enforces unique RubricEvaluation per (courseId, teamId, studentId) including NULL studentId", () => {
    const model = Prisma.dmmf.datamodel.models.find(
      (item) => item.name === "RubricEvaluation",
    );
    expect(model?.uniqueFields).toContainEqual([
      "courseId",
      "teamId",
      "studentId",
    ]);

    const uniqueMigrationSql = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "prisma",
        "migrations",
        "20261212140000_rubric_evaluation_uniqueness",
        "migration.sql",
      ),
      "utf8",
    );
    expect(uniqueMigrationSql).toContain(
      'PARTITION BY "courseId", "teamId", "studentId"',
    );
    expect(uniqueMigrationSql).toContain(
      'CREATE UNIQUE INDEX "RubricEvaluation_courseId_teamId_studentId_key"',
    );
    expect(uniqueMigrationSql).toContain("NULLS NOT DISTINCT");
  });
});

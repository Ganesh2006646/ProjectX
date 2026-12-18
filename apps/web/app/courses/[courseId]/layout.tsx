import type { ReactNode } from "react";
import { ScopeSwitcher } from "../../../components/scope-switcher";

export default function CourseLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <main className="courseShell">
      <ScopeSwitcher />
      <div className="courseContent">{children}</div>
    </main>
  );
}

"use client";

import {
  useEffect,
  useRef,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TableHTMLAttributes,
} from "react";
import { Icon, type IconName } from "./icons";

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

export function Button({
  variant = "primary",
  className = "",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      type={type}
      className={`pxButton pxButton--${variant} ${className}`.trim()}
      {...props}
    />
  );
}

export function Card({
  as = "div",
  className = "",
  children,
  ...props
}: HTMLAttributes<HTMLElement> & {
  as?: "article" | "section" | "div";
  children: ReactNode;
}) {
  const Element = as;
  return (
    <Element className={`pxCard ${className}`.trim()} {...props}>
      {children}
    </Element>
  );
}

export function Badge({
  variant = "neutral",
  className = "",
  children,
}: {
  variant?: "neutral" | "primary" | "success" | "warning" | "danger";
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={`pxBadge pxBadge--${variant} ${className}`.trim()}>
      {children}
    </span>
  );
}

export function TextInput({
  className = "",
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`pxInput ${className}`.trim()} {...props} />;
}

export function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div className={`pxSkeleton ${className}`.trim()} aria-hidden="true" />
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
  className = "",
}: {
  title: string;
  description: string;
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`pxEmptyState ${className}`.trim()}>
      {icon && <div className="pxEmptyStateIcon">{icon}</div>}
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}

export function Notice({
  variant = "info",
  children,
  className = "",
}: {
  variant?: "info" | "success" | "warning" | "error";
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      className={`pxNotice pxNotice--${variant} ${className}`.trim()}
      role={variant === "error" ? "alert" : "status"}
    >
      {children}
    </p>
  );
}

export function Toast({
  message,
  variant = "success",
  onDismiss,
}: {
  message: string;
  variant?: "success" | "error";
  onDismiss: () => void;
}) {
  const icon: IconName = variant === "success" ? "projects" : "close";

  useEffect(() => {
    const timer = window.setTimeout(onDismiss, 5000);
    return () => window.clearTimeout(timer);
  }, [onDismiss]);

  return (
    <div
      className={`pxToast pxToast--${variant}`}
      role={variant === "error" ? "alert" : "status"}
    >
      <Icon name={icon} size={16} />
      <span>{message}</span>
      <Button
        variant="ghost"
        aria-label="Dismiss notification"
        onClick={onDismiss}
      >
        <Icon name="close" size={15} />
      </Button>
    </div>
  );
}

export function Table({
  className = "",
  children,
  ...props
}: TableHTMLAttributes<HTMLTableElement>) {
  return (
    <table className={`pxTable ${className}`.trim()} {...props}>
      {children}
    </table>
  );
}

export function Modal({
  title,
  eyebrow = "ProjectX",
  children,
  onClose,
}: {
  title: string;
  eyebrow?: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    dialogRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div
      className="pxModalBackdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="pxModal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="px-modal-title"
        tabIndex={-1}
      >
        <div className="pxModalHeader">
          <div>
            <span className="sectionEyebrow">{eyebrow}</span>
            <h2 id="px-modal-title">{title}</h2>
          </div>
          <Button
            variant="ghost"
            className="pxModalClose"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <Icon name="close" size={17} />
          </Button>
        </div>
        {children}
      </section>
    </div>
  );
}

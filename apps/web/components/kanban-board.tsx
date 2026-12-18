"use client";

import {
  DndContext,
  DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  ChangeEvent,
  FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { apiFetch } from "../lib/api";

type Assignee = { id: string; name: string } | null;
type BoardTask = {
  id: string;
  teamId: string;
  columnId: string;
  title: string;
  description: string | null;
  position: number;
  assigneeId: string | null;
  attachmentKey: string | null;
  assignee: Assignee;
};
type BoardColumn = {
  id: string;
  teamId: string;
  title: string;
  position: number;
  tasks: BoardTask[];
};
type DragData =
  | { kind: "column"; columnId: string }
  | { kind: "task"; columnId: string; taskId: string };

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const EXTENSION_TO_CONTENT_TYPE: Record<string, string> = {
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".csv": "text/csv",
  ".json": "application/json",
  ".zip": "application/zip",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".doc": "application/msword",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx":
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
const ALLOWED_ATTACHMENT_TYPES = new Set([
  ...Object.values(EXTENSION_TO_CONTENT_TYPE),
  "application/x-zip-compressed",
]);

function resolveAttachmentContentType(file: File): string {
  const reported = file.type.split(";")[0].trim().toLowerCase();
  if (reported) {
    return reported;
  }
  const dot = file.name.lastIndexOf(".");
  const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : "";
  return EXTENSION_TO_CONTENT_TYPE[ext] ?? "";
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : "Something went wrong";
}

function TaskCard({
  task,
  onDelete,
  onDownload,
  disabled,
}: {
  task: BoardTask;
  onDelete: (task: BoardTask) => void;
  onDownload: (task: BoardTask) => void;
  disabled: boolean;
}) {
  const draggable = useDraggable({
    id: `drag-task-${task.id}`,
    data: {
      kind: "task",
      taskId: task.id,
      columnId: task.columnId,
    } satisfies DragData,
    disabled,
  });
  const droppable = useDroppable({
    id: `drop-task-${task.id}`,
    data: {
      kind: "task",
      taskId: task.id,
      columnId: task.columnId,
    } satisfies DragData,
  });
  const setNodeRef = (node: HTMLElement | null) => {
    draggable.setNodeRef(node);
    droppable.setNodeRef(node);
  };
  const transform = draggable.transform;

  return (
    <article
      ref={setNodeRef}
      className={`taskCard${droppable.isOver ? " isDropTarget" : ""}${draggable.isDragging ? " isDragging" : ""}`}
      style={
        transform
          ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` }
          : undefined
      }
    >
      <div className="taskCardHeader">
        <button
          type="button"
          className="dragHandle"
          aria-label={`Drag task ${task.title}`}
          {...draggable.attributes}
          {...draggable.listeners}
        >
          ::
        </button>
        <button
          type="button"
          className="iconButton dangerText"
          disabled={disabled}
          aria-label={`Delete task ${task.title}`}
          onClick={() => onDelete(task)}
        >
          Delete
        </button>
      </div>
      <strong>{task.title}</strong>
      {task.description && (
        <p className="taskDescription">{task.description}</p>
      )}
      <div className="taskCardFooter">
        {task.assignee && (
          <span className="assigneePill">{task.assignee.name}</span>
        )}
        {task.attachmentKey && (
          <button
            type="button"
            className="attachmentButton"
            onClick={() => onDownload(task)}
          >
            Download attachment
          </button>
        )}
      </div>
    </article>
  );
}

function AddTaskForm({
  teamId,
  columnId,
  disabled,
  onCreate,
}: {
  teamId: string;
  columnId: string;
  disabled: boolean;
  onCreate: (input: {
    columnId: string;
    title: string;
    description?: string;
    attachmentKey?: string;
  }) => Promise<void>;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [attachmentKey, setAttachmentKey] = useState("");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  async function uploadFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }

    if (file.size < 1) {
      setError("Cannot attach an empty file.");
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setError("File exceeds the 10 MB maximum attachment size.");
      return;
    }
    const contentType = resolveAttachmentContentType(file);
    if (!ALLOWED_ATTACHMENT_TYPES.has(contentType)) {
      setError(
        "Unsupported file type. Allowed: PDF, text/Markdown/CSV/JSON, ZIP, Office documents, and PNG/JPEG/WEBP/GIF images.",
      );
      return;
    }

    setUploading(true);
    setError("");
    try {
      const signed = await apiFetch<{
        uploadUrl: string;
        attachmentKey: string;
      }>(`/teams/${encodeURIComponent(teamId)}/files/presign-upload`, {
        method: "POST",
        body: JSON.stringify({
          fileName: file.name,
          contentType,
          sizeBytes: file.size,
        }),
      });
      const uploadResponse = await fetch(signed.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": contentType },
        body: file,
      });
      if (!uploadResponse.ok) {
        throw new Error(
          `Upload to object storage failed (status ${uploadResponse.status}). Check R2 bucket CORS settings and try again.`,
        );
      }
      setAttachmentKey(signed.attachmentKey);
    } catch (cause) {
      if (cause instanceof TypeError) {
        setError(
          "Upload to object storage failed. Verify network connectivity and R2 CORS configuration.",
        );
      } else {
        setError(errorText(cause));
      }
    } finally {
      setUploading(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      await onCreate({
        columnId,
        title,
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(attachmentKey ? { attachmentKey } : {}),
      });
      setTitle("");
      setDescription("");
      setAttachmentKey("");
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  return (
    <form className="addTaskForm" onSubmit={submit}>
      <input
        aria-label="Task title"
        placeholder="Task title"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        maxLength={200}
        required
      />
      <textarea
        aria-label="Task description"
        placeholder="Description (optional)"
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        maxLength={20000}
        rows={2}
      />
      <div className="taskFormActions">
        <input
          ref={fileInput}
          className="visuallyHidden"
          type="file"
          onChange={uploadFile}
          disabled={disabled || uploading}
        />
        <button
          type="button"
          className="secondaryButton compactButton"
          disabled={disabled || uploading}
          onClick={() => fileInput.current?.click()}
        >
          {uploading
            ? "Uploading..."
            : attachmentKey
              ? "File attached"
              : "Attach file"}
        </button>
        <button
          type="submit"
          className="primaryButton compactButton"
          disabled={disabled || uploading || !title.trim()}
        >
          Add task
        </button>
      </div>
      {error && (
        <p className="inlineError" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function BoardColumnView({
  column,
  disabled,
  onCreateTask,
  onDeleteTask,
  onDownloadTask,
}: {
  column: BoardColumn;
  disabled: boolean;
  onCreateTask: (input: {
    columnId: string;
    title: string;
    description?: string;
    attachmentKey?: string;
  }) => Promise<void>;
  onDeleteTask: (task: BoardTask) => void;
  onDownloadTask: (task: BoardTask) => void;
}) {
  const columnDrag = useDraggable({
    id: `drag-column-${column.id}`,
    data: { kind: "column", columnId: column.id } satisfies DragData,
    disabled,
  });
  const columnDrop = useDroppable({
    id: `drop-column-${column.id}`,
    data: { kind: "column", columnId: column.id } satisfies DragData,
  });

  return (
    <section
      ref={columnDrop.setNodeRef}
      className={`kanbanColumn${columnDrop.isOver ? " isDropTarget" : ""}`}
    >
      <header className="kanbanColumnHeader">
        <button
          ref={columnDrag.setNodeRef}
          type="button"
          className="columnDragHandle"
          aria-label={`Drag column ${column.title}`}
          {...columnDrag.attributes}
          {...columnDrag.listeners}
        >
          <span>::</span>
          <strong>{column.title}</strong>
        </button>
        <span className="taskCount">{column.tasks.length}</span>
      </header>
      <div className="kanbanTaskList">
        {column.tasks.map((task) => (
          <TaskCard
            key={task.id}
            task={task}
            disabled={disabled}
            onDelete={onDeleteTask}
            onDownload={onDownloadTask}
          />
        ))}
        {column.tasks.length === 0 && (
          <p className="columnDropHint">Drop a task here</p>
        )}
      </div>
      <AddTaskForm
        teamId={column.teamId}
        columnId={column.id}
        disabled={disabled}
        onCreate={onCreateTask}
      />
    </section>
  );
}

export function KanbanBoard({
  teamId,
  onTaskCountChange,
}: {
  teamId: string;
  onTaskCountChange?: (taskCount: number) => void;
}) {
  const [columns, setColumns] = useState<BoardColumn[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [newColumnTitle, setNewColumnTitle] = useState("");
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor),
  );

  const loadBoard = useCallback(async () => {
    const result = await apiFetch<{ columns: BoardColumn[] }>(
      `/teams/${encodeURIComponent(teamId)}/board`,
    );
    setColumns(result.columns);
  }, [teamId]);

  useEffect(() => {
    if (!loading && onTaskCountChange) {
      onTaskCountChange(
        columns.reduce((sum, column) => sum + column.tasks.length, 0),
      );
    }
  }, [columns, loading, onTaskCountChange]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    loadBoard()
      .catch((cause: unknown) => {
        if (active) {
          setError(errorText(cause));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [loadBoard]);

  async function createTask(input: {
    columnId: string;
    title: string;
    description?: string;
    attachmentKey?: string;
  }) {
    const task = await apiFetch<BoardTask>(
      `/teams/${encodeURIComponent(teamId)}/tasks`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    );
    setColumns((current) =>
      current.map((column) =>
        column.id === input.columnId
          ? {
              ...column,
              tasks: [...column.tasks, task].sort(
                (a, b) => a.position - b.position,
              ),
            }
          : column,
      ),
    );
  }

  async function createColumn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = newColumnTitle.trim();
    if (!title) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      await apiFetch<BoardColumn>(
        `/teams/${encodeURIComponent(teamId)}/columns`,
        {
          method: "POST",
          body: JSON.stringify({ title }),
        },
      );
      setNewColumnTitle("");
      await loadBoard();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  async function deleteTask(task: BoardTask) {
    if (!window.confirm(`Delete "${task.title}"?`)) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      await apiFetch<void>(
        `/teams/${encodeURIComponent(teamId)}/tasks/${encodeURIComponent(task.id)}`,
        { method: "DELETE" },
      );
      setColumns((current) =>
        current.map((column) => ({
          ...column,
          tasks: column.tasks.filter((item) => item.id !== task.id),
        })),
      );
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  async function downloadTaskAttachment(task: BoardTask) {
    if (!task.attachmentKey) {
      return;
    }
    const downloadTab = window.open("about:blank", "_blank");
    if (!downloadTab) {
      setError("Allow pop-ups to download this attachment");
      return;
    }
    try {
      const result = await apiFetch<{ downloadUrl: string }>(
        `/teams/${encodeURIComponent(teamId)}/files/presign-download?key=${encodeURIComponent(task.attachmentKey)}`,
      );
      downloadTab.location.href = result.downloadUrl;
    } catch (cause) {
      downloadTab.close();
      setError(errorText(cause));
    }
  }

  async function moveColumn(activeColumnId: string, targetColumnId: string) {
    const targetPosition = columns.findIndex(
      (column) => column.id === targetColumnId,
    );
    if (targetPosition < 0 || activeColumnId === targetColumnId) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      await apiFetch<void>(
        `/teams/${encodeURIComponent(teamId)}/columns/${encodeURIComponent(activeColumnId)}/move`,
        { method: "PATCH", body: JSON.stringify({ position: targetPosition }) },
      );
      await loadBoard();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  async function moveTask(activeTaskId: string, target: DragData) {
    const sourceColumn = columns.find((column) =>
      column.tasks.some((task) => task.id === activeTaskId),
    );
    const targetColumnId = target.columnId;
    const targetColumn = columns.find((column) => column.id === targetColumnId);
    const movingTask = sourceColumn?.tasks.find(
      (task) => task.id === activeTaskId,
    );
    if (
      !sourceColumn ||
      !targetColumn ||
      !movingTask ||
      (target.kind === "column" && targetColumn.id === sourceColumn.id)
    ) {
      return;
    }
    if (target.kind === "task" && target.taskId === activeTaskId) {
      return;
    }

    const sameColumn = sourceColumn.id === targetColumn.id;
    const sourceRemaining = sourceColumn.tasks.filter(
      (task) => task.id !== activeTaskId,
    );
    const destinationTasks = sameColumn
      ? sourceRemaining
      : [...targetColumn.tasks];
    const targetIndex =
      target.kind === "task"
        ? destinationTasks.findIndex((task) => task.id === target.taskId)
        : destinationTasks.length;
    destinationTasks.splice(
      targetIndex < 0 ? destinationTasks.length : targetIndex,
      0,
      {
        ...movingTask,
        columnId: targetColumn.id,
      },
    );

    const updates: Array<{
      task: BoardTask;
      columnId: string;
      position: number;
    }> = [];
    if (!sameColumn) {
      sourceRemaining.forEach((task, position) =>
        updates.push({ task, columnId: sourceColumn.id, position }),
      );
    }
    destinationTasks.forEach((task, position) =>
      updates.push({ task, columnId: targetColumn.id, position }),
    );
    const changed = updates.filter(
      ({ task, columnId, position }) =>
        task.columnId !== columnId || task.position !== position,
    );
    if (changed.length === 0) {
      return;
    }

    const reorderedColumns = sameColumn
      ? [
          {
            columnId: targetColumn.id,
            taskIds: destinationTasks.map((task) => task.id),
          },
        ]
      : [
          {
            columnId: sourceColumn.id,
            taskIds: sourceRemaining.map((task) => task.id),
          },
          {
            columnId: targetColumn.id,
            taskIds: destinationTasks.map((task) => task.id),
          },
        ];

    const optimisticColumns = columns.map((column) => {
      if (column.id === sourceColumn.id && !sameColumn) {
        return {
          ...column,
          tasks: sourceRemaining.map((task, position) => ({
            ...task,
            position,
          })),
        };
      }
      if (column.id === targetColumn.id) {
        return {
          ...column,
          tasks: destinationTasks.map((task, position) => ({
            ...task,
            columnId: targetColumn.id,
            position,
          })),
        };
      }
      return column;
    });

    const previousColumns = columns;
    setColumns(optimisticColumns);
    setBusy(true);
    setError("");
    try {
      const updatedBoard = await apiFetch<{
        teamId: string;
        columns: BoardColumn[];
      }>(`/teams/${encodeURIComponent(teamId)}/tasks/reorder`, {
        method: "PATCH",
        body: JSON.stringify({ columns: reorderedColumns }),
      });
      setColumns(updatedBoard.columns);
    } catch (cause) {
      setColumns(previousColumns);
      setError(errorText(cause));
      await loadBoard().catch((reloadError: unknown) =>
        setError(errorText(reloadError)),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDragEnd(event: DragEndEvent) {
    if (!event.over || busy) {
      return;
    }
    const active = event.active.data.current as DragData | undefined;
    const target = event.over.data.current as DragData | undefined;
    if (!active || !target) {
      return;
    }
    if (active.kind === "column") {
      await moveColumn(active.columnId, target.columnId);
    } else {
      await moveTask(active.taskId, target);
    }
  }

  return (
    <section className="boardPanel">
      <div className="panelHeading">
        <div>
          <div className="cardLabel">Team planning</div>
          <h2>Kanban board</h2>
        </div>
        <span className="readOnlyBadge">Private board</span>
      </div>
      {error && (
        <p className="errorMessage" role="alert">
          {error}
        </p>
      )}
      {loading ? (
        <p className="mutedText">Loading board...</p>
      ) : (
        <>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <div className="kanbanBoard">
              {columns.map((column) => (
                <BoardColumnView
                  key={column.id}
                  column={column}
                  disabled={busy}
                  onCreateTask={createTask}
                  onDeleteTask={deleteTask}
                  onDownloadTask={downloadTaskAttachment}
                />
              ))}
              <form className="newColumnForm" onSubmit={createColumn}>
                <label htmlFor="new-column-title">Add a column</label>
                <input
                  id="new-column-title"
                  value={newColumnTitle}
                  onChange={(event) => setNewColumnTitle(event.target.value)}
                  placeholder="e.g. In review"
                  maxLength={80}
                  disabled={busy}
                />
                <button
                  className="secondaryButton"
                  type="submit"
                  disabled={busy || !newColumnTitle.trim()}
                >
                  Add column
                </button>
              </form>
            </div>
          </DndContext>
          {columns.length === 0 && (
            <p className="emptyState boardEmpty">
              Create your first column to start the team board.
            </p>
          )}
        </>
      )}
    </section>
  );
}

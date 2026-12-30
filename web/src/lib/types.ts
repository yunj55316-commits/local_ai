export type Mode = "agent" | "plan" | "chat";

export type ToolSegment = {
  type: "tool";
  id: string;
  name: string;
  input: Record<string, unknown>;
  output: string;
  status: "running" | "ok" | "error";
};

export type Segment = { type: "text"; text: string } | { type: "thinking"; text: string } | ToolSegment;

export const SHAPES = ["box", "sphere", "cylinder", "cone", "torus", "crystal", "tree", "house", "rocket", "lamp"] as const;
export type Shape = (typeof SHAPES)[number];

export type SceneObject = {
  name: string;
  shape: Shape;
  color: string;
  /** x and z are on the build pad (-3..3), y is height above the floor */
  position: [number, number, number];
  scale: number;
  spin?: boolean;
};

export type PlanItem = { text: string; status: "pending" | "active" | "done" };

export type FileInfo = { id: number; name: string; content: string; version: number; updatedAt: string };
export type ChatInfo = { id: number; title: string; starred: boolean; updatedAt: string };
export type Message = {
  id: number;
  role: "user" | "assistant";
  content: string;
  segments: Segment[];
  attachments: string[];
  feedback: number;
};
export type Config = {
  provider: "anthropic" | "openai" | "demo";
  models: string[];
  defaultModel: string;
  protected: boolean;
  error?: string;
};

export type StreamEvent =
  | { type: "start"; chatId: number; title: string; userMessageId: number }
  | { type: "text"; delta: string }
  | { type: "thinking"; delta: string }
  | { type: "tool_start"; id: string; name: string }
  | { type: "tool_input"; id: string; input: Record<string, unknown> }
  | { type: "tool_end"; id: string; output: string; status: "ok" | "error" }
  | { type: "files" }
  | { type: "scene" }
  | { type: "plan"; items: PlanItem[] }
  | { type: "error"; message: string }
  | { type: "done"; messageId: number };

"use client";

import { memo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

function Pre({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  return (
    <div className="group relative">
      <pre ref={ref}>{children}</pre>
      <button
        className="absolute right-2 top-2 rounded-md border border-line bg-card px-2 py-0.5 text-xs opacity-60 group-hover:opacity-100"
        onClick={() => {
          navigator.clipboard?.writeText(ref.current?.innerText ?? "");
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export default memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: Pre,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {children}
            </a>
          ),
          // remote images in model output could leak data through their URL, so show a link instead
          img: ({ src, alt }) => (
            <a href={String(src ?? "")} target="_blank" rel="noreferrer noopener">
              [image: {alt || "link"}]
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});

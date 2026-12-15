import { clockStamp } from "@beads-ui/core";
import { type MouseEvent, type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  ProjectResource,
  ProjectSource,
  ProjectStatus,
  ProjectsPayload,
  ProjectTarget,
  ProjectView,
} from "./api.ts";

export interface ProjectLinks {
  href(target: ProjectTarget): string;
  go(target: ProjectTarget): void;
}

const STATUS_TEXT: Readonly<Record<ProjectStatus, string>> = {
  ready: "Ready",
  empty: "Empty",
  partial: "Partial",
  unavailable: "Unavailable",
  stale: "Stale",
};

const VIEW_LABELS: Readonly<Record<ProjectView["view"], string>> = {
  board: "Board",
  backlog: "Backlog",
  sprints: "Sprints",
  queue: "Queue",
  roadmap: "Roadmap",
  analytics: "Analytics",
  sessions: "Sessions",
};

const LINK =
  "inline-flex min-h-6 items-center rounded-md border border-border px-2 text-sm underline-offset-2 hover:underline pointer-coarse:min-h-11";
const WRAP = "min-w-0 [overflow-wrap:anywhere]";

const stamp = (iso: string) => clockStamp(Date.parse(iso), new Date().getTimezoneOffset());

function Destination({
  target,
  links,
  className,
  children,
}: {
  target: ProjectTarget;
  links: ProjectLinks;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={links.href(target)}
      className={className}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        links.go(target);
      }}
    >
      {children}
    </a>
  );
}

function Views({ views, links }: { views: readonly ProjectView[]; links: ProjectLinks }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {views.map((entry) => (
        <li key={entry.view}>
          <Destination target={entry.target} links={links} className={LINK}>
            {VIEW_LABELS[entry.view]}
          </Destination>
        </li>
      ))}
    </ul>
  );
}

function sourceText(source: ProjectSource): string {
  const status = source.configured ? STATUS_TEXT[source.status] : "Not configured";
  const since =
    source.status === "stale" && source.lastSuccess !== undefined
      ? `, last good read ${stamp(source.lastSuccess)}`
      : "";
  return `${status}${since}`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

const matches = (filter: string, ...texts: (string | undefined)[]) =>
  filter === "" || texts.some((text) => text?.toLowerCase().includes(filter) === true);

function liveness(resource: ProjectResource): string {
  if (resource.liveness === "queue") {
    return `Work queue: ${resource.state ?? "liveness reported"}`;
  }
  return "Beads assignee: liveness unavailable";
}

export function ProjectsView({
  data,
  error,
  links,
  onRetry,
}: {
  data: ProjectsPayload | undefined;
  error: { source: string; message: string } | undefined;
  links: ProjectLinks;
  onRetry: () => void;
}) {
  const [text, setText] = useState("");
  const filter = text.trim().toLowerCase();
  const filterId = useId();
  const stores = (data?.stores ?? []).filter((store) =>
    matches(filter, store.name, store.selector),
  );
  const held = (data?.resources ?? []).filter(
    (entry) =>
      entry.type === "held" &&
      matches(filter, entry.title, entry.repository, entry.host, entry.session),
  );
  const sessions = (data?.resources ?? []).filter(
    (entry) =>
      (entry.type === "session" || entry.type === "assignee") &&
      matches(filter, entry.title, entry.repository, entry.host),
  );
  const review = data?.resources.find((entry) => entry.type === "view");
  const showAggregate = data !== undefined && matches(filter, data.aggregate.name);
  return (
    <div className="flex min-w-0 flex-col gap-4 p-3">
      {error !== undefined && (
        <p className="bu-read-error" role="alert">
          <strong>{error.source}</strong> failed: {error.message}
        </p>
      )}
      {data === undefined && error === undefined && (
        <p className="bu-dim" aria-busy="true">
          Reading this deployment...
        </p>
      )}
      {data !== undefined && (
        <>
          <Section title={data.scope.label}>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>As of {stamp(data.asOf)}</span>
              <Button
                variant="outline"
                size="sm"
                className="pointer-coarse:min-h-11"
                onClick={onRetry}
              >
                Read again
              </Button>
            </div>
            <ul aria-label="Sources" className="flex flex-col gap-1 text-sm">
              {data.sources.map((source) => (
                <li key={source.id} className={WRAP} data-status={source.status}>
                  <strong>{source.label}</strong>: {sourceText(source)}
                  {source.message === undefined ? null : (
                    <span className="block text-muted-foreground">{source.message}</span>
                  )}
                </li>
              ))}
            </ul>
            {data.health.map((line) => (
              <p key={line} className={`app-problem ${WRAP}`}>
                {line}
              </p>
            ))}
          </Section>
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={filterId} className="text-sm font-medium">
              Filter projects
            </label>
            <Input
              id={filterId}
              type="search"
              value={text}
              onChange={(event) => setText(event.target.value)}
              className="max-w-80 pointer-coarse:min-h-11"
            />
          </div>
          <Section title="Stores">
            <ul className="flex min-w-0 flex-col gap-3">
              {showAggregate && (
                <li>
                  <section aria-label={data.aggregate.name} className="flex flex-col gap-1">
                    <h3 className="font-medium">{data.aggregate.name}</h3>
                    <Views views={data.aggregate.views} links={links} />
                  </section>
                </li>
              )}
              {stores.map((store) => (
                <li key={store.selector}>
                  <section aria-label={store.selector} className="flex min-w-0 flex-col gap-1">
                    <h3 className={`font-medium ${WRAP}`}>
                      {store.name}
                      {store.name === store.selector ? null : (
                        <span className="ms-2 text-sm text-muted-foreground">{store.selector}</span>
                      )}
                    </h3>
                    {store.status !== "ready" && (
                      <p className={`text-sm text-(--bu-error) ${WRAP}`}>
                        {STATUS_TEXT[store.status]}
                        {store.error === undefined
                          ? ""
                          : `: ${store.error.source ?? "the read"} failed: ${store.error.message}`}
                      </p>
                    )}
                    <Views views={store.views} links={links} />
                  </section>
                </li>
              ))}
              {stores.length === 0 && !showAggregate && (
                <li className="bu-dim">No store matches the filter.</li>
              )}
            </ul>
          </Section>
          <Section title="Review">
            {review !== undefined && (
              <p>
                <Destination target={review.target} links={links} className={LINK}>
                  {review.title}
                </Destination>
              </p>
            )}
            {held.length === 0 ? (
              <p className="bu-dim text-sm">No held item to show.</p>
            ) : (
              <ul aria-label="Held items" className="flex min-w-0 flex-col gap-2">
                {held.map((entry) => (
                  <li key={entry.id} className={`flex flex-col text-sm ${WRAP}`}>
                    <Destination target={entry.target} links={links} className="underline">
                      {entry.title}
                    </Destination>
                    <span className="text-muted-foreground">
                      {[entry.repository, entry.host, entry.session]
                        .filter((part) => part !== undefined)
                        .join(" · ")}
                      {entry.target.view === "review" ? " · opens in Review" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Sessions">
            {sessions.length === 0 ? (
              <p className="bu-dim text-sm">No session to show.</p>
            ) : (
              <ul aria-label="Sessions and assignees" className="flex min-w-0 flex-col gap-2">
                {sessions.map((entry) => (
                  <li key={entry.id} className={`flex flex-col text-sm ${WRAP}`}>
                    <Destination target={entry.target} links={links} className="underline">
                      {entry.title}
                    </Destination>
                    <span className="text-muted-foreground">
                      {[entry.repository, entry.host, liveness(entry)]
                        .filter((part) => part !== undefined)
                        .join(" · ")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
    </div>
  );
}

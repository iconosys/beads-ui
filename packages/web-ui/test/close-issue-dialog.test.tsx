import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { CloseIssueDialog } from "../src/index.ts";

afterEach(cleanup);

it("should submit the chosen class and explanation when both are present", async () => {
  const confirm = vi.fn();
  render(
    <CloseIssueDialog
      label="BU-1"
      classes={["done", "stale"]}
      onCancel={vi.fn()}
      onConfirm={confirm}
    />,
  );
  const reason = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Close reason" });
  const submit = screen.getByRole<HTMLButtonElement>("button", { name: "Close task" });
  expect(reason.value).toBe("done: ");
  await userEvent.click(submit);
  expect(confirm).not.toHaveBeenCalled();

  await userEvent.type(reason, "test");
  await userEvent.selectOptions(screen.getByRole("combobox"), "stale");
  expect(reason.value).toBe("stale: test");
  await userEvent.click(submit);
  expect(confirm).toHaveBeenCalledExactlyOnceWith("stale: test");
});

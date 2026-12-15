import { Dialog } from "@base-ui/react/dialog";
import { validCloseReason } from "@beads-ui/core";
import { useState } from "react";

interface CloseIssueDialogProps {
  label: string;
  classes: readonly string[];
  onCancel(): void;
  onConfirm(reason: string): void;
}

export function CloseIssueDialog({ label, classes, onCancel, onConfirm }: CloseIssueDialogProps) {
  const [kind, setKind] = useState(classes.includes("done") ? "done" : (classes[0] ?? ""));
  const [reason, setReason] = useState(`${kind}: `);
  const valid = validCloseReason(reason, [kind]);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="bu-backdrop" />
        <Dialog.Popup className="bu-palette bu-bulk">
          <Dialog.Title className="bu-bulk-title">Close {label}</Dialog.Title>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (valid) onConfirm(reason.trim());
            }}
          >
            <label className="bu-field">
              Close reason class
              <select
                value={kind}
                onChange={(event) => {
                  const next = event.target.value;
                  setKind(next);
                  setReason((previous) => `${next}: ${previous.replace(/^[a-z][a-z_-]*:\s*/, "")}`);
                }}
              >
                {classes.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label className="bu-field">
              Close reason
              <textarea
                className="bu-textarea"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <div className="bu-bulk-actions">
              <Dialog.Close className="bu-button">Cancel</Dialog.Close>
              <button type="submit" className="bu-button" disabled={!valid}>
                Close task
              </button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

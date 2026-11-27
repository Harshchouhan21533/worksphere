import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatusPill } from "./StatusPill";

describe("StatusPill", () => {
  it("renders a human-readable status label", () => {
    render(<StatusPill status="IN_PROGRESS" />);
    expect(screen.getByText("in progress")).toBeInTheDocument();
  });
});
"use client";
import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  /** What shows instead, with a way to try again. */
  fallback: (retry: () => void) => ReactNode;
  /** A new value (another page, another card) clears the failure. */
  resetKey?: unknown;
  children?: ReactNode;
}
interface State { failed: boolean; key: unknown }

/**
 * Keeps a part that fails to draw (or to load) from taking the whole window with it: that part shows `fallback`,
 * and the rest of the app carries on. React needs a class for this.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, key: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return Object.is(props.resetKey, state.key) ? null : { failed: false, key: props.resetKey };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error("A part of C-LINK couldn't be shown:", error, info.componentStack);
  }

  private readonly retry = () => this.setState({ failed: false });

  render(): ReactNode {
    return this.state.failed ? this.props.fallback(this.retry) : this.props.children;
  }
}

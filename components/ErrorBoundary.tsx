"use client";

import React, { Component, ReactNode } from "react";

interface Props {
  children: ReactNode;
  fallbackMessage?: string;
}

interface State {
  hasError: boolean;
  error?: Error;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error("Uncaught error:", error, errorInfo);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center p-6 border border-red-900 bg-red-950/20 rounded-xl h-full w-full">
          <div className="text-red-500 font-bold mb-2">⚠ Something went wrong</div>
          <p className="text-sm text-red-400 text-center max-w-md">
            {this.props.fallbackMessage || "An error occurred in this component. The rest of the page should still function."}
          </p>
          <button 
            className="mt-4 px-3 py-1 bg-neutral-800 hover:bg-neutral-700 text-white rounded text-xs font-bold transition-colors"
            onClick={() => this.setState({ hasError: false, error: undefined })}
          >
            Try Again
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}

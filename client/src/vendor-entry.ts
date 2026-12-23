// Build entry used only to let esbuild split shared libraries into a
// separate chunk from the page code. The page does not load this file
// directly; both entries import the same shared chunk.
import React from "react";
import * as ReactDOM from "react-dom/client";
import * as Query from "@tanstack/react-query";
import * as Zod from "zod";

export { React, ReactDOM, Query, Zod };

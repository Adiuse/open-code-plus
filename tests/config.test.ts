import test from "node:test";
import assert from "node:assert/strict";
import { isPathInside, isPathWithinAllowedRoots } from "../src/path.js";

test("isPathInside accepts the root itself", () => {
  assert.equal(isPathInside("/home/user/Projects", "/home/user/Projects"), true);
});

test("isPathInside accepts a descendant", () => {
  assert.equal(isPathInside("/home/user/Projects", "/home/user/Projects/app"), true);
});

test("isPathInside rejects a sibling with a shared prefix", () => {
  assert.equal(isPathInside("/home/user/Projects", "/home/user/Projects-evil/app"), false);
});

test("isPathInside rejects parent traversal result", () => {
  assert.equal(isPathInside("/home/user/Projects/app", "/home/user/Projects"), false);
});

test("project directory may equal an explicitly configured allowedRoot", () => {
  assert.equal(
    isPathWithinAllowedRoots("/home/user/atls", ["/home/user/atls"], true),
    true,
  );
});

test("project directory may be a descendant of an allowedRoot", () => {
  assert.equal(
    isPathWithinAllowedRoots("/home/user/Projects/atls", ["/home/user/Projects"], true),
    true,
  );
});

test("worker directory cannot claim an allowedRoot itself", () => {
  assert.equal(
    isPathWithinAllowedRoots("/home/user/Projects", ["/home/user/Projects"], false),
    false,
  );
});

test("worker directory may be a strict descendant of an allowedRoot", () => {
  assert.equal(
    isPathWithinAllowedRoots("/home/user/Projects/worktrees/backend", ["/home/user/Projects"], false),
    true,
  );
});

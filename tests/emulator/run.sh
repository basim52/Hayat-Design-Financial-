#!/usr/bin/env bash
# Runs the Firestore rules + consignment store tests on the local Firestore emulator (needs Java 11+).
# Uses a demo- project id, so nothing touches the real Firebase project.
set -euo pipefail
cd "$(dirname "$0")"
cp ../../firestore.rules .rules-under-test.rules  # the emulator only reads rules inside this folder
npx -y firebase-tools@14 emulators:exec --only firestore --project demo-hayat \
  "node --test --test-concurrency=1 rules.test.ts store-firestore.test.ts legacy.test.ts edit.test.ts"

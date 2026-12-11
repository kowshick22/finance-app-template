#!/bin/bash
# Double-click to start the finance app (or run: ./start.command)
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then echo "Node.js is not installed. In Terminal run:  brew install node"; read -p "Press Enter to close"; exit 1; fi
(sleep 2; open http://localhost:3000) &
echo "Finance app starting. Keep this window open. To stop: press Control+C here."
npm start

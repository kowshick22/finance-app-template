#!/bin/bash
# Double-click to stop the finance app (or run: ./stop.command)
pids=$(lsof -ti :3000)
if [ -n "$pids" ]; then kill $pids && echo "Finance app stopped."; else echo "The app was not running."; fi
sleep 1

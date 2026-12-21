#!/bin/bash
# usage: walks.sh <suffix>  — the four iPhone WebKit walks on the build served at port 5344, exports included.
# S: a scratch folder with WebKit in $S/pw (see HANDOFF, "WebKit for the iPhone walks"); logs go to $S/gate.
# OLD: the test set's folder (see HANDOFF, "Rebuild the test set"). Walk outputs go to $OLD/g3v/walk-out.
S=${S:-/tmp/claude-0/s/875695567112/scratchpad}
OLD=${OLD:-/tmp/claude-0/-home-user-formfilling/af7b822a-7d87-5705-8c5a-33c489b3e762/scratchpad}
cd /home/user/formfilling
export PLAYWRIGHT_BROWSERS_PATH=$S/pw
mkdir -p $S/gate
sfx=$1
walk() { # walk <log name> <walk name> <pdf> [flags]
  local log=$S/gate/walk-$1$sfx.log; shift
  ( node memory/tools/walk.cjs webkit "$@" > $log 2>&1; echo "exit $?" >> $log ) &
}
walk v18 TXR-v18$sfx $OLD/forms/TXR-v18.pdf --export
walk rental Rental$sfx $OLD/testdocs/Rental.pdf --export
wait
walk lease TXR-2007c$sfx $OLD/forms/TXR-2007-clean.pdf --export
walk lease-sign TXR-2007c$sfx-sign $OLD/forms/TXR-2007-clean.pdf --export --sign
wait
echo done > $S/gate/walks$sfx.done

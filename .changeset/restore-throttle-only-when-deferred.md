---
'@partylayer/sdk': patch
---

A wallet list read while no saved session is waiting for a retry no longer uses up the 5-second retry window. Before, the app's list on mount could stop a saved session from being restored when its wallet recovered and the user opened the picker within 5 seconds.

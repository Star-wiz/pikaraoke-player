"""Launch this checkout with local dependencies. Never edit the installed package."""
from pathlib import Path
import sys

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from pikaraoke.app import main

    main()

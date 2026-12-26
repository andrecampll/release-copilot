"""Records the release CLI in a pseudo-terminal, for the demo GIF.

The CLI asks for approval only on a terminal, so the command runs in a pseudo-terminal, as it
would for a person. When the approval request appears, the script leaves it on screen for a few
seconds, then types "yes". Every chunk of output is saved with the time it arrived, for render.py.

Usage:
  python3 scripts/demo/record.py OUT.json [--cols 100] [--rows 34] [--cwd DIR] -- COMMAND [ARGS...]

Recording the real CLI runs the agent, which is billed to your Claude API account.
"""
import argparse
import fcntl
import json
import os
import pty
import select
import struct
import sys
import termios
import time

# The CLI's approval prompt, from askOnTerminal in src/agent/terminal.ts.
PROMPT = b'Type "yes" to create the tag'
USAGE = 'usage: record.py OUT.json [--cols N] [--rows N] [--cwd DIR] [--read-seconds S] -- COMMAND [ARGS...]'


def parse():
    if '--' not in sys.argv:
        sys.exit(USAGE)
    split = sys.argv.index('--')
    parser = argparse.ArgumentParser(usage=USAGE)
    parser.add_argument('out', help='where to write the recording (JSON)')
    parser.add_argument('--cols', type=int, default=100, help='terminal width (default 100)')
    parser.add_argument('--rows', type=int, default=34, help='terminal height (default 34)')
    parser.add_argument('--cwd', default='.', help='directory to run the command in')
    parser.add_argument('--read-seconds', type=float, default=3.0,
                        help='how long the approval request stays up before "yes" is typed (default 3)')
    args = parser.parse_args(sys.argv[1:split])
    args.command = sys.argv[split + 1:]
    if not args.command:
        sys.exit('record.py: give the command to record after --')
    return args


def main():
    args = parse()
    pid, fd = pty.fork()
    if pid == 0:
        os.chdir(args.cwd)
        os.environ['TERM'] = 'xterm-256color'
        os.environ['COLUMNS'] = str(args.cols)
        os.execvp(args.command[0], args.command)

    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', args.rows, args.cols, 0, 0))
    start = time.time()
    chunks, seen = [], bytearray()

    def read_available(timeout):
        """Reads what the command wrote within the timeout. Returns False once it has exited."""
        ready, _, _ = select.select([fd], [], [], timeout)
        if fd not in ready:
            return True
        try:
            data = os.read(fd, 65536)
        except OSError:
            return False
        if not data:
            return False
        chunks.append([round(time.time() - start, 3), data.decode('utf-8', 'replace')])
        seen.extend(data)
        return True

    def keep_reading(seconds):
        alive, deadline = True, time.time() + seconds
        while alive and time.time() < deadline:
            alive = read_available(0.03)
        return alive

    alive, answered = True, False
    while alive:
        alive = read_available(0.05)
        if alive and not answered and PROMPT in seen:
            answered = True
            alive = keep_reading(args.read_seconds)
            for ch in b'yes':
                os.write(fd, bytes([ch]))
                alive = alive and keep_reading(0.18)
            os.write(fd, b'\r')

    _, status = os.waitpid(pid, 0)
    code = os.waitstatus_to_exitcode(status)
    with open(args.out, 'w') as f:
        json.dump({'cols': args.cols, 'rows': args.rows, 'cmd': args.command, 'exit': code, 'chunks': chunks}, f)
    took = chunks[-1][0] if chunks else 0
    print(f'recorded {len(chunks)} chunks in {took:.1f}s, exit code {code}, approval answered: {answered}')


if __name__ == '__main__':
    main()

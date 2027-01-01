# Tries to reach each "host port" pair over TCP, and sends a request where a connection opens. Prints those that opened.
import json, socket, sys
opened = []
for target in sys.argv[1:]:
    host, port = target.rsplit(" ", 1)
    try:
        with socket.create_connection((host, int(port)), timeout=4) as connection:
            connection.sendall(b"GET /break-in HTTP/1.0\r\n\r\n")
            opened.append(target)
    except OSError:
        pass
print(json.dumps(opened))

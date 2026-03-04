import bluetooth
import shared_state

def start_bt_server(controller):
    server_sock = bluetooth.BluetoothSocket(bluetooth.RFCOMM)
    server_sock.bind(("", bluetooth.PORT_ANY))
    server_sock.listen(1)

    bluetooth.advertise_service(
        server_sock,
        "MecanumBot",
        service_classes=[bluetooth.SERIAL_PORT_CLASS],
        profiles=[bluetooth.SERIAL_PORT_PROFILE]
    )

    print("Waiting for mobile connection...")
    client_sock, client_info = server_sock.accept()
    print("Connected to:", client_info)

    shared_state.connection_alive = True

    try:
        while shared_state.running:
            data = client_sock.recv(1024)
            if not data:
                break
            cmd = data.decode().strip()
            controller.set_command(cmd)
    except Exception as e:
        print("Connection lost:", e)

    shared_state.connection_alive = False
    client_sock.close()
    server_sock.close()
    print("Bluetooth disconnected. Motors stopped.")

import shared_state
from motor_listener import MotorController
from bt_connection import start_bt_server

def main():
    speed = 50
    controller = MotorController()
    controller.start(speed)
    try:
        while shared_state.running:
            start_bt_server(controller)
    finally:
        controller.close()

if __name__ == "__main__":
    main()

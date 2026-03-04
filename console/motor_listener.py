from gpiozero import DigitalOutputDevice
from time import sleep
import threading

MAX_PULSE_DELAY = 0.0005

PIN_MAP = {
    "FL": (17, 27),
    "FR": (23, 24),
    "BL": (5,  6),
    "BR": (21, 20),
}

COMMAND_TABLE = {
    "w": [("L","F"), ("R","F"), ("L","F"), ("R","F")],
    "s": [("L","B"), ("R","B"), ("L","B"), ("R","B")],
    "a": [("L","F"), ("R","B"), ("L","B"), ("R","F")],
    "d": [("L","B"), ("R","F"), ("L","F"), ("R","B")],
    "q": [("L","B"), ("R","F"), ("L","B"), ("R","F")],
    "e": [("L","F"), ("R","B"), ("L","F"), ("R","B")],
    "z": [("L","F"), ("R","S"), ("L","S"), ("R","F")],
    "x": [("L","S"), ("R","F"), ("L","F"), ("R","S")],
    "c": [("L","S"), ("R","B"), ("L","B"), ("R","S")],
    "v": [("L","B"), ("R","S"), ("L","S"), ("R","B")],
    "p": [("L","S"), ("R","S"), ("L","S"), ("R","S")],
}

VALID_COMMANDS = set(COMMAND_TABLE.keys())


class MotorController:

    def __init__(self):
        self.dir_pins = {
            wheel: DigitalOutputDevice(pins[0])
            for wheel, pins in PIN_MAP.items()
        }
        self.pul_pins = {
            wheel: DigitalOutputDevice(pins[1])
            for wheel, pins in PIN_MAP.items()
        }
        self._command = "p"
        self._running = False
        self._thread  = None
        self._lock    = threading.Lock()

    def start(self, speed_pct: float) -> None:
        self._running = True
        self._thread  = threading.Thread(
            target=self._motor_loop,
            args=(speed_pct,),
            daemon=True,
        )
        self._thread.start()

    def stop(self) -> None:
        self._running = False
        if self._thread:
            self._thread.join()

    def set_command(self, cmd: str) -> None:
        if cmd in VALID_COMMANDS:
            with self._lock:
                self._command = cmd

    def _pulse_delay(self, speed_pct: float) -> float:
        return MAX_PULSE_DELAY * (1.0 - speed_pct / 100.0)

    def _apply_direction(self, wheel, side, motion):
        if motion == "S":
            return
        pin = self.dir_pins[wheel]
        pin.value = (1 if motion == "F" else 0) if side == "L" else (0 if motion == "F" else 1)

    def _apply_command(self, cmd):
        for wheel, (side, motion) in zip(["FL","FR","BL","BR"], COMMAND_TABLE[cmd]):
            self._apply_direction(wheel, side, motion)

    def _pulse_active_wheels(self, cmd, delay):
        active = [
            self.pul_pins[wheel]
            for wheel, (_, motion) in zip(["FL","FR","BL","BR"], COMMAND_TABLE[cmd])
            if motion != "S"
        ]
        for pin in active: pin.on()
        sleep(delay)
        for pin in active: pin.off()

    def close(self) -> None:
        """Release all GPIO pins so they are not busy on next run."""
        self.stop()
        for pin in self.dir_pins.values():
            pin.close()
        for pin in self.pul_pins.values():
            pin.close()

    def _motor_loop(self, speed_pct):
        delay = self._pulse_delay(speed_pct)
        while self._running:
            with self._lock:
                cmd = self._command
            if cmd == "p":
                sleep(0.05)
                continue
            self._apply_command(cmd)
            self._pulse_active_wheels(cmd, delay)

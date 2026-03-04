package com.mecanumbot.controller.bluetooth

sealed class BluetoothConnectionState {
    object Idle : BluetoothConnectionState()
    object Connecting : BluetoothConnectionState()
    object Connected : BluetoothConnectionState()
    data class Error(val message: String) : BluetoothConnectionState()
}

package com.mecanumbot.controller.bluetooth

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import java.io.IOException

@SuppressLint("MissingPermission")
class BotBluetoothManager(context: Context) {

    companion object {
        // RFCOMM channel matching the Pi's bt_connection.py CHANNEL = 1
        private const val RFCOMM_CHANNEL = 1
    }

    private val bluetoothAdapter: BluetoothAdapter? =
        (context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager?)?.adapter

    private var socket: BluetoothSocket? = null

    private val _connectionState =
        MutableStateFlow<BluetoothConnectionState>(BluetoothConnectionState.Idle)
    val connectionState: StateFlow<BluetoothConnectionState> = _connectionState

    // ── Queries ──────────────────────────────────────────────────────────────

    fun isBluetoothEnabled(): Boolean = bluetoothAdapter?.isEnabled == true

    fun getPairedDevices(): List<BluetoothDevice> =
        bluetoothAdapter?.bondedDevices?.toList() ?: emptyList()

    // ── Connection ───────────────────────────────────────────────────────────

    suspend fun connect(device: BluetoothDevice): Boolean = withContext(Dispatchers.IO) {
        _connectionState.value = BluetoothConnectionState.Connecting
        try {
            // Cancel ongoing discovery to speed up connection
            bluetoothAdapter?.cancelDiscovery()

            @Suppress("DEPRECATION")
            val createRfcommSocket = device.javaClass.getMethod("createRfcommSocket", Int::class.java)
            val newSocket = createRfcommSocket.invoke(device, RFCOMM_CHANNEL) as BluetoothSocket
            newSocket.connect()
            socket = newSocket
            _connectionState.value = BluetoothConnectionState.Connected
            true
        } catch (e: IOException) {
            _connectionState.value =
                BluetoothConnectionState.Error(e.message ?: "Connection failed")
            false
        }
    }

    // ── Commands ─────────────────────────────────────────────────────────────

    suspend fun sendCommand(command: String) = withContext(Dispatchers.IO) {
        try {
            socket?.outputStream?.write(command.toByteArray())
            socket?.outputStream?.flush()
        } catch (e: IOException) {
            _connectionState.value =
                BluetoothConnectionState.Error("Send failed: ${e.message}")
        }
    }

    // ── Cleanup ──────────────────────────────────────────────────────────────

    fun disconnect() {
        try {
            socket?.close()
        } catch (_: IOException) {}
        socket = null
        _connectionState.value = BluetoothConnectionState.Idle
    }
}

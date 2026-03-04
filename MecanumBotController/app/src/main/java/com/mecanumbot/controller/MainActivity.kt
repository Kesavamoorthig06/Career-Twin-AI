package com.mecanumbot.controller

import android.Manifest
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import com.mecanumbot.controller.ui.screens.ConnectionScreen
import com.mecanumbot.controller.ui.screens.ControlScreen
import com.mecanumbot.controller.ui.theme.MecanumBotTheme
import com.mecanumbot.controller.viewmodel.BotViewModel

class MainActivity : ComponentActivity() {

    private val viewModel: BotViewModel by viewModels()

    // Permission launcher – asks at startup
    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        val allGranted = permissions.values.all { it }
        viewModel.onPermissionsResult(allGranted)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        requestBluetoothPermissions()

        setContent {
            MecanumBotTheme {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color    = MaterialTheme.colorScheme.background
                ) {
                    val navController  = rememberNavController()
                    val isConnected by viewModel.isConnected.collectAsStateWithLifecycle()

                    NavHost(
                        navController  = navController,
                        startDestination = "connection"
                    ) {
                        composable("connection") {
                            ConnectionScreen(
                                viewModel  = viewModel,
                                onConnected = { navController.navigate("control") }
                            )
                        }
                        composable("control") {
                            ControlScreen(
                                viewModel     = viewModel,
                                onDisconnected = {
                                    navController.popBackStack("connection", inclusive = false)
                                }
                            )
                        }
                    }
                }
            }
        }
    }

    private fun requestBluetoothPermissions() {
        val permissions = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            arrayOf(
                Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_SCAN,
                Manifest.permission.ACCESS_FINE_LOCATION
            )
        } else {
            arrayOf(
                Manifest.permission.ACCESS_FINE_LOCATION
            )
        }
        permissionLauncher.launch(permissions)
    }

    override fun onDestroy() {
        super.onDestroy()
        viewModel.disconnect()
    }
}
